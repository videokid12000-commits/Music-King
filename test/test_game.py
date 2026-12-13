"""End-to-end test of the game rules against a local Postgres loaded with stubs.sql + schema.sql."""
import json, uuid, sys
import psycopg

DSN = "host=/tmp port=5433 user=postgres dbname=game"
db = psycopg.connect(DSN, autocommit=True)
db.execute("grant select on all tables in schema public to authenticated")  # Supabase does this by default

A, B, C = (str(uuid.uuid4()) for _ in range(3))
for uid, name in ((A, "Alice"), (B, "Bob"), (C, "Cara")):
    db.execute("insert into auth.users (id, email, raw_user_meta_data) values (%s, %s, %s)",
               (uid, f"{name.lower()}@x.com", json.dumps({"full_name": name, "picture": "http://pic"})))

def call(uid, sql, *args):
    db.execute("reset role")
    db.execute("select set_config('request.jwt.claim.sub', %s, false)", (uid,))
    db.execute("set role authenticated")
    try:
        row = db.execute(sql, args).fetchone()
        return row[0] if row else None
    finally:
        db.execute("reset role")

def expect_error(uid, sql, *args, contains=""):
    try:
        call(uid, sql, *args)
    except psycopg.Error as e:
        msg = str(e).splitlines()[0]
        assert contains.lower() in msg.lower(), msg
        return msg
    raise AssertionError(f"expected error containing {contains!r}")

def admin(sql, *args):
    db.execute("reset role")
    return db.execute(sql, args)

def state(uid, mid):
    return call(uid, "select public.get_state(%s)", mid)

n = 0
def track(title, artist="Artist"):
    global n
    n += 1
    return json.dumps({"trackId": 1000 + n, "title": title, "artist": artist, "artworkUrl": "a",
                       "previewUrl": f"https://audio/{n}.m4a", "trackUrl": "https://music/x"})
DECOYS = json.dumps([{"title": t, "artist": "Z"} for t in ("Decoy One", "Decoy Two", "Decoy Three", "Decoy Four")])

def pick(uid, mid, title, artist="Artist"):
    call(uid, "select public.submit_pick(%s, %s::jsonb, %s::jsonb)", mid, track(title, artist), DECOYS)

def correct_index(uid_listener, mid):
    st = state(uid_listener, mid)
    opp = B if uid_listener == A else A
    return admin("""select e.correct_option from entries e join rounds r on r.id = e.round_id
                    join matches m on m.id = r.match_id and r.round_no = m.round_no
                    where m.id = %s and e.player = %s""", mid, opp).fetchone()[0]

ok = lambda label: print("  ✓", label)

print("Profiles + permissions")
assert admin("select count(*) from profiles").fetchone()[0] == 3; ok("profiles created by trigger")
assert call(A, "select count(*) from entries") == 0; ok("RLS hides secret song rows from players")
expect_error(A, "select public._advance(gen_random_uuid())", contains="permission denied"); ok("internal functions are not callable")

print("Invite and accept")
inv = call(A, "select public.create_match(1)")
mid, code = inv["id"], inv["invite_code"]
assert call(B, "select public.get_invite(%s)", code)["host"]["name"] == "Alice"; ok("invite shows host name")
expect_error(A, "select public.accept_match(%s)", code, contains="own invite"); ok("can't accept own invite")
assert str(call(B, "select public.accept_match(%s)", code)) == mid; ok("Bob accepts")
expect_error(C, "select public.get_state(%s)", mid, contains="not in this game"); ok("outsiders can't see the game")
assert call(C, "select count(*) from matches") == 0; ok("outsiders can't read the match row")

print("Round 1: spin alternation and hidden picks")
s = state(A, mid)
assert s["round"]["phase"] == "spin" and s["round"]["spinner"] == A; ok("Player 1 (Alice) spins first")
expect_error(B, "select public.spin(%s)", mid, contains="not your turn"); ok("Bob can't spin out of turn")
g = call(A, "select public.spin(%s)", mid)
assert state(B, mid)["round"]["genre_id"] == g; ok("both players see the same genre")
pick(A, mid, "Alice Song One")
sb = state(B, mid)
assert sb["round"]["opponent"]["song_status"] == "ready" and "title" not in json.dumps(sb["round"]["opponent"]); ok("Bob sees Alice locked in, but not her song")
assert sb["round"]["mine"]["clip_url"] is None; ok("no listening until both have picked")
expect_error(B, "select public.submit_pick(%s, %s::jsonb, %s::jsonb)", mid, json.dumps({"trackId": 1001, "title": "Alice Song One", "artist": "Artist", "previewUrl": "u"}), DECOYS, contains="already been played"); ok("same song can't be picked twice")
pick(B, mid, "Bob Song One")
sa = state(A, mid)
assert sa["round"]["phase"] == "listen" and sa["round"]["mine"]["listen_status"] == "listening" and sa["round"]["mine"]["clip_url"]; ok("both start listening")
assert sa["round"]["mine"]["options"] is None; ok("quiz options hidden until you say yes")

print("Veto")
call(A, "select public.veto(%s)", mid)
sb = state(B, mid)
assert sb["round"]["mine"]["song_status"] == "pending" and sb["round"]["mine"]["vetoed_count"] == 1; ok("Bob must re-pick after Alice's veto")
expect_error(A, "select public.veto(%s)", mid, contains="only veto while listening")
pick(B, mid, "Bob Song Two")
sa = state(A, mid)
assert sa["round"]["mine"]["listen_status"] == "listening" and sa["round"]["mine"]["veto_used"]; ok("Alice listens to Bob's new song")
assert sb["round"]["mine"]["listen_status"] in ("waiting",); ok("Bob's own listening was paused while he re-picked")

print("Both know each other's songs -> draw")
call(A, "select public.answer(%s, 'yes')", mid)
assert len(state(A, mid)["round"]["mine"]["options"]) == 4; ok("Alice gets 4 options")
assert call(A, "select public.answer_quiz(%s, %s)", mid, correct_index(A, mid)) is True
call(B, "select public.answer(%s, 'yes')", mid)
assert call(B, "select public.answer_quiz(%s, %s)", mid, correct_index(B, mid)) is True
s = state(A, mid)
assert s["history"][0]["outcome"] == "draw" and s["round"]["no"] == 2; ok("draw, round 2 starts")
assert s["round"]["spinner"] == B; ok("Bob spins after a draw")
assert s["history"][0]["p2"]["song"]["title"] == "Bob Song Two"; ok("songs revealed after the round")

print("Round 2: 'yes' but wrong quiz answer counts as not knowing")
call(B, "select public.spin(%s)", mid)
pick(A, mid, "Alice Song Two"); pick(B, mid, "Bob Song Three")
call(A, "select public.answer(%s, 'yes')", mid)
wrong = (correct_index(A, mid) + 1) % 4
assert call(A, "select public.answer_quiz(%s, %s)", mid, wrong) is False
call(B, "select public.answer(%s, 'no')", mid)
s = state(A, mid)
assert s["history"][0]["outcome"] == "draw" and s["round"]["spinner"] == A; ok("both didn't know -> draw, Alice spins")

print("Round 3: timeouts count against the slow player")
call(A, "select public.spin(%s)", mid)
pick(A, mid, "Alice Song Three")
admin("update entries set pick_deadline = now() - interval '1 minute' where song_status = 'pending'")
assert call(A, "select public.resolve_timeouts(%s)", mid) is True
s = state(A, mid)
assert s["round"]["opponent"]["song_status"] == "forfeit" and s["round"]["mine"]["listen_status"] == "done"; ok("Bob forfeits his pick; Alice can't be scored on by it")
sb = state(B, mid)
assert sb["round"]["mine"]["listen_status"] == "listening"; ok("Bob still has to listen to Alice's song")
admin("update entries set listen_deadline = now() - interval '1 minute' where listen_status = 'listening'")
call(B, "select public.resolve_timeouts(%s)", mid)
s = state(A, mid)
assert s["match"]["status"] == "finished" and s["match"]["winner"] == A; ok("Bob ran out of time -> Alice scores and wins")

print("Weekly rule and leaderboard")
inv2 = call(B, "select public.create_match(1)")
expect_error(A, "select public.accept_match(%s)", inv2["invite_code"], contains="limit on this invite"); ok("1-per-week pair cannot play twice")
lb = call(C, "select public.get_leaderboard()")
assert lb["rows"][0]["name"] == "Alice" and lb["rows"][0]["points"] == 1 and lb["rows"][1]["points"] == 0; ok("leaderboard: Alice 1, Bob 0")
lm = call(A, "select public.list_my_matches()")
assert any(x["status"] == "finished" for x in lm); ok("home list works")

print("Real score: Alice knows Bob's song, Bob doesn't know Alice's")
inv3 = call(C, "select public.create_match(2)")
m3 = str(call(A, "select public.accept_match(%s)", inv3["invite_code"]))
call(C, "select public.spin(%s)", m3)
call(C, "select public.submit_pick(%s, %s::jsonb, %s::jsonb)", m3, track("Cara Song"), DECOYS)
call(A, "select public.submit_pick(%s, %s::jsonb, %s::jsonb)", m3, track("Alice Song One"), DECOYS)  # allowed: different pair
call(C, "select public.answer(%s, 'no')", m3)
call(A, "select public.answer(%s, 'yes')", m3)
ci = admin("""select e.correct_option from entries e join rounds r on r.id=e.round_id where r.match_id=%s and e.player=%s""", m3, C).fetchone()[0]
call(A, "select public.answer_quiz(%s, %s)", m3, ci)
s = state(C, m3)
assert s["match"]["winner"] == A and s["history"][0]["outcome"] == "p2"; ok("Alice scores as player 2")
lb = call(A, "select public.get_leaderboard()")["rows"]
assert lb[0]["points"] == 2 and lb[0]["win_rate"] == 100 and lb[0]["losses"] == 0; ok("Alice: 2 points, 100% win rate")
bob = next(r for r in lb if r["name"] == "Bob")
assert bob["win_rate"] == 0 and bob["losses"] == 1; ok("Bob: 0% win rate, 1 loss")
print("Games per week")
expect_error(A, "select public.create_match(8)", contains="between 1 and 7"); ok("limit must be 1-7")
assert call(A, "select public.get_invite(%s)", inv3["invite_code"])["games_per_week"] == 2; ok("invite shows games per week")
inv4 = call(A, "select public.create_match(2)")
assert str(call(C, "select public.accept_match(%s)", inv4["invite_code"])) == inv4["id"]; ok("2-per-week pair can start a second game")
admin("update matches set status = 'finished', winner = %s where id = %s", A, inv4["id"])
inv5 = call(C, "select public.create_match(2)")
expect_error(A, "select public.accept_match(%s)", inv5["invite_code"], contains="limit on this invite"); ok("third game that week is blocked")
inv6 = call(C, "select public.create_match(3)")
assert call(A, "select public.accept_match(%s)", inv6["invite_code"]); ok("an invite with a higher limit allows it")
print("\nAll game-rule tests passed.")
