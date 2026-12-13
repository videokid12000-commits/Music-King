"""Renders each screen of the built app with a faked Supabase backend and saves phone-sized screenshots."""
import json, sys, time, datetime as dt
from playwright.sync_api import sync_playwright

BASE = "http://localhost:4173"
ME, OPP = "11111111-1111-1111-1111-111111111111", "22222222-2222-2222-2222-222222222222"
GENRES = [{"id": i + 1, "name": n, "color": c} for i, (n, c) in enumerate([
    ("Pop", "#FF5D8F"), ("Rock", "#E94F37"), ("Hip-Hop", "#F6AE2D"), ("R&B", "#9B5DE5"), ("Country", "#C28E5C"),
    ("Reggae", "#2BB673"), ("Jazz", "#3A86FF"), ("Electronic", "#00BBF9"), ("Soul", "#F15BB5"),
    ("Gospel", "#FEE440"), ("Latin", "#FB8500"), ("Afrobeats", "#06D6A0")])]
now = dt.datetime.now(dt.timezone.utc)
iso = lambda s: (now + dt.timedelta(seconds=s)).isoformat()
players = [{"id": ME, "name": "Jordan Smith", "avatar": None, "slot": 1},
           {"id": OPP, "name": "Taylor Brown", "avatar": None, "slot": 2}]
hist = [{"no": 1, "genre": "Reggae", "genre_id": 6, "outcome": "draw",
         "p1": {"song": {"title": "Sweet Island Dub", "artist": "Coral Sound", "artwork": None}, "forfeit": False, "knew": True, "answer": "yes", "quiz_correct": True, "timed_out": False},
         "p2": {"song": {"title": "Harbour Lights", "artist": "The Tidewalkers", "artwork": None}, "forfeit": False, "knew": True, "answer": "yes", "quiz_correct": True, "timed_out": False}}]

def state(phase, mine=None, opp=None, status="active", history=hist, genre_id=6, spun=-60, winner=None):
    base_m = {"song_status": "pending", "pick_deadline": iso(240), "vetoed_count": 0, "song": None,
              "listen_status": "waiting", "listen_deadline": None, "quiz_deadline": None, "answer": None,
              "veto_used": False, "clip_url": None, "options": None}
    base_o = {"song_status": "pending", "pick_deadline": iso(240), "vetoed_count": 0, "listen_status": "waiting",
              "listen_deadline": None, "quiz_deadline": None, "veto_used": False}
    base_m.update(mine or {}); base_o.update(opp or {})
    return {"server_now": now.isoformat(), "me": ME,
            "match": {"id": "m1", "status": status, "invite_code": "abc123xyz0", "games_per_week": 3, "player1": ME, "player2": OPP,
                      "winner": winner, "round_no": 2, "version": 1},
            "players": players,
            "round": {"no": 2, "phase": phase, "spinner": ME, "genre_id": None if phase == "spin" else genre_id,
                      "spun_at": None if phase == "spin" else iso(spun), "mine": base_m, "opponent": base_o},
            "history": history}

SONG = {"title": "Midnight Ferry", "artist": "Lowtide", "artwork": None}
OPTS = [{"title": "Harbour Lights", "artist": "The Tidewalkers"}, {"title": "Blue Mahoe", "artist": "Kingston Kin"},
        {"title": "Rum Shop Radio", "artist": "Sol Riddim"}, {"title": "Conch Shell Calling", "artist": "Grand Turk Five"}]
SCENES = {
    "1_home": ("/", None),
    "1b_challenge": ("/", None),
    "2_spin": ("/match/m1", state("spin")),
    "2b_spun_jazz": ("/match/m1", state("pick", genre_id=7, spun=0)),
    "3_pick": ("/match/m1", state("pick")),
    "4_waiting": ("/match/m1", state("pick", mine={"song_status": "ready", "song": SONG})),
    "5_listen": ("/match/m1", state("listen", mine={"song_status": "ready", "song": SONG, "listen_status": "listening", "listen_deadline": iso(22), "clip_url": "https://x/clip.m4a"}, opp={"song_status": "ready", "listen_status": "listening", "listen_deadline": iso(22)})),
    "6_quiz": ("/match/m1", state("listen", mine={"song_status": "ready", "song": SONG, "listen_status": "quiz", "quiz_deadline": iso(8), "clip_url": "https://x/clip.m4a", "options": OPTS, "answer": "yes", "veto_used": True}, opp={"song_status": "ready", "listen_status": "done"})),
    "7_finished": ("/match/m1", state("reveal", status="finished", winner=ME, history=[dict(hist[0], no=2, outcome="p1", p2=dict(hist[0]["p2"], knew=False, answer="no"))] + hist)),
    "8_leaderboard": ("/leaderboard", None),
    "9_invite": ("/match/m1", dict(state("spin"), match=dict(state("spin")["match"], status="invited", player2=None, round_no=0), round=None, history=[], players=players[:1])),
}
RPC = {
    "list_my_matches": [{"id": "m1", "status": "active", "round_no": 2, "your_turn": True, "opponent": {"name": "Taylor Brown"}},
                        {"id": "m0", "status": "finished", "winner": ME, "opponent": {"name": "Sam Lee"}}],
    "get_leaderboard": {"month": "2026-12", "rows": [{"id": ME, "name": "Jordan Smith", "points": 3, "played": 4, "losses": 1, "win_rate": 75},
                                                     {"id": "33", "name": "Sam Lee", "points": 3, "played": 6, "losses": 3, "win_rate": 50},
                                                     {"id": OPP, "name": "Taylor Brown", "points": 1, "played": 4, "losses": 3, "win_rate": 25}]},
    "ensure_profile": None,
}
ITUNES = {"results": [{"trackId": i, "title": t, "artist": a, "artworkUrl": "", "previewUrl": "https://x/p.m4a",
                       "trackUrl": "", "genre": "Reggae"} for i, (t, a) in enumerate(
    [("Midnight Ferry", "Lowtide"), ("Sunsplash Morning", "Coral Sound"), ("Pepperpot", "Island Kings")])]}

session = {"access_token": "x", "refresh_token": "y", "token_type": "bearer", "expires_in": 3600,
           "expires_at": int(time.time()) + 86400,
           "user": {"id": ME, "aud": "authenticated", "role": "authenticated", "email": "j@x.com",
                    "user_metadata": {"full_name": "Jordan Smith"}, "app_metadata": {}}}

errors = []
with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--autoplay-policy=no-user-gesture-required"])
    for name, (path, st) in SCENES.items():
        ctx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
        ctx.add_init_script(f"localStorage.setItem('sb-demo-auth-token', {json.dumps(json.dumps(session))})")
        page = ctx.new_page()
        page.on("pageerror", lambda e, n=name: errors.append(f"{n}: {e}"))
        page.on("console", lambda m, n=name: m.type == "error" and "WebSocket" not in m.text and "Failed to load resource" not in m.text and errors.append(f"{n}: {m.text}"))
        def make_rpc(st):
            def rpc(route):
                fn = route.request.url.split("/rpc/")[1].split("?")[0]
                body = st if fn == "get_state" else RPC.get(fn)
                route.fulfill(status=200, content_type="application/json", body=json.dumps(body))
            return rpc
        rpc = make_rpc(st)
        def _unused(route):
            fn = route.request.url.split("/rpc/")[1].split("?")[0]
            body = st if fn == "get_state" else RPC.get(fn)
            route.fulfill(status=200, content_type="application/json", body=json.dumps(body))
        page.route("**/rest/v1/rpc/**", rpc)
        page.route("**/rest/v1/genres**", lambda r: r.fulfill(status=200, content_type="application/json", body=json.dumps(GENRES)))
        page.route("**/api/itunes**", lambda r: r.fulfill(status=200, content_type="application/json", body=json.dumps(ITUNES)))
        page.route("**/realtime/**", lambda r: r.abort())
        page.route("https://x/**", lambda r: r.abort())
        page.goto(BASE + path)
        page.wait_for_timeout(1200)
        if name == "1b_challenge":
            page.click("text=Challenge someone"); page.click("[aria-label='3 per week']"); page.wait_for_timeout(300)
        if name == "2b_spun_jazz":
            page.wait_for_timeout(3900)
        if name == "3_pick":
            page.fill("input", "ferry"); page.wait_for_timeout(900)
        page.screenshot(path=f"test/shots/{name}.png", full_page=True)
        ctx.close()
    b.close()
print("\n".join(errors) if errors else "no page errors")
