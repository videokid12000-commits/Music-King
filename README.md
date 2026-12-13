# Music King

A two-player music game for phones (formerly called Genre Spin). Players take turns spinning a genre wheel, and each of them picks a song in that genre. They then listen to each other's song blind and try to stump one another. Everything happens live on both screens.

Built with free services only:

| Piece | Service | Cost |
|---|---|---|
| Database, live updates, Google sign-in | Supabase (Free plan) | $0 |
| Website hosting + daily keep-alive | Vercel (Hobby plan, personal use) | $0 |
| Song search and 30-second clips | Apple iTunes Search API | $0, no account needed |

---

## How the game works (as built)

1. **Challenge.** A player taps **Challenge someone**, chooses **how many games a week** the two of them will play (1 to 7), and shares the private invite link. Accepting the invite means agreeing to that number. The game starts when the other player accepts. The inviter is Player 1.
2. **Spin.** Player 1 spins first, then turns alternate every round, draws included. Spinning only works while both players have the game open, so both can watch the wheel. The server chooses the genre, so both screens land on the same one.
3. **Pick (5 minutes).** Each player searches Apple's catalogue and locks in a song in that genre. Picks stay hidden until both are in. A song used once between two players can never be used again by that pair.
4. **Listen (30 seconds).** Each player hears the other's song as a 30-second clip with no title shown, then answers **Yes, I know it** or **No**.
5. **Prove it (30 seconds).** A "Yes" must be backed up by choosing the right song out of 4 options. A wrong choice counts as "No".
6. **Veto (once per round).** While listening, a player can veto the song as not fitting the genre. The other player then gets a fresh 5 minutes to pick again.
7. **Score.** You get the point if you knew their song and they did NOT know yours. Every other outcome is a draw, and the next round starts with the other player spinning. The game ends when someone scores.
8. **Season.** Each won game is worth 1 point on a monthly leaderboard. The leaderboard also shows each player's win rate and win–loss record. Players are ranked by points, and a tie on points goes to the higher win rate. The leaderboard resets every calendar month, and past months stay viewable.

Decisions I made to fill gaps (all easy to change):
- **The veto happens while listening.** Showing the opponent the song title before the quiz would give the answer away, so you veto by ear.
- **Running out of time counts against you.** No pick in time means your song counts as "known", so you can't score with it. No answer in time counts as "No", and so does running out of time in the quiz.
- **Games per week.** The challenger sets the limit and the opponent agrees by accepting. Only one game between the same two players can be in progress at a time. Once a pair reaches its weekly limit, new invites between them are refused until next week, unless one of them sends an invite with a higher limit. Weeks run Monday to Sunday and months follow UTC time.
- **Leaderboard fairness.** Pairs who play more often can earn more points, so the win rate is shown alongside so you can compare players fairly.
- **One shared leaderboard.** It covers everyone who uses your copy of the app.
- **Fixed genre list.** There are 12 genres: Pop, Rock, Hip-Hop, R&B, Country, Reggae, Jazz, Electronic, Soul, Gospel, Latin and Afrobeats. To change them, edit the `genres` table in Supabase before you start playing.

---

## Setup (about 30 minutes, no coding)

You'll need free accounts on **Supabase**, **Google Cloud**, **GitHub** and **Vercel**.

### 1. Create the database (Supabase)
1. Go to supabase.com and sign in. Click **New project**, pick the **Free** plan, choose a name and password, and wait for it to finish.
2. Open **SQL Editor**, then **New query**. Paste in the entire contents of `supabase/schema.sql` and click **Run**. You should see "Success".
3. Go to **Project Settings → API** (in newer versions, **API Keys**) and copy:
   - the **Project URL**, which looks like `https://abcd1234.supabase.co`
   - the **anon / publishable** key (never use the `service_role` or secret key)

### 2. Turn on "Sign in with Google"
1. Go to console.cloud.google.com and create a project.
2. Open **APIs & Services → OAuth consent screen**. Choose **External**, fill in the app name and your email, and save.
3. Open **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   - Application type: **Web application**
   - Authorized redirect URI: `https://YOUR-PROJECT.supabase.co/auth/v1/callback` (use your Project URL from step 1)
4. Copy the **Client ID** and **Client secret**.
5. Back in Supabase, open **Authentication → Sign In / Providers → Google**. Turn it on, paste the ID and secret, and save.

### 3. Put the website online (GitHub + Vercel)
1. Create a new GitHub repository and upload everything in this folder. The `.gitignore` file already skips files that don't belong in it.
2. Go to vercel.com, click **Add New → Project**, and import the repository. Vercel detects **Vite** on its own.
3. Under **Environment Variables**, add:
   - `VITE_SUPABASE_URL`: your Project URL
   - `VITE_SUPABASE_ANON_KEY`: your anon/publishable key
   - `ITUNES_COUNTRY` (optional): the 2-letter Apple Music country to search, for example `US` or `GB`. The default is `US`.
4. Click **Deploy**. You'll get a web address like `https://music-king.vercel.app`.

### 4. Tell Supabase your web address
In Supabase, open **Authentication → URL Configuration**:
- **Site URL**: `https://music-king.vercel.app` (your address)
- **Redirect URLs**: add `https://music-king.vercel.app/**`

### 5. Play
Open your web address on your phone, sign in with Google, tap **Challenge someone**, and send the link to your opponent.

To make it feel like a real app, use **Add to Home Screen**. On iPhone it's in Safari's Share menu. On Android it's in Chrome's ⋮ menu.

---

## Good to know
- **Keeping the free database awake.** Supabase pauses free projects after a week of low activity. `vercel.json` runs `/api/keepalive` once a day so that never happens.
- **Missing songs.** A few songs aren't in Apple's catalogue or have no preview clip, so they won't appear in search.
- **Personal use only.** Vercel's free Hobby plan is for non-commercial use. If you ever charge money, you'd need a paid plan or another host.

## Changing things
- **Timings.** At the top of `supabase/schema.sql`, change `_cfg_pick_time`, `_cfg_listen_time` or `_cfg_quiz_time`. Re-run the file in the SQL Editor afterwards.
- **Genres.** In Supabase, open **Table Editor → genres** and edit the names and colours. 8 to 16 genres fit nicely on the wheel.
- **App name and colours.** Edit `index.html`, `public/manifest.webmanifest` and the variables at the top of `src/styles.css`.

## Not in this version yet
- **Reminders** (push notifications) for "it's your turn" or "you haven't played this week". For now, the home screen marks games where it's **Your turn!**.

## For developers
```bash
npm install
cp .env.example .env        # fill in your Supabase values
npm run dev                 # http://localhost:5173 (add http://localhost:5173/** to Supabase Redirect URLs)
```
Project layout: `src/` holds the React app, `api/` holds the Vercel functions (iTunes search proxy and keep-alive), and `supabase/schema.sql` holds all tables and game rules. The game rules run as Postgres functions, so players can't cheat by editing the app.

Tests (need a local Postgres 16 and `pip install psycopg[binary]`):
```bash
createdb game && psql -d game -f test/stubs.sql -f supabase/schema.sql
python3 test/test_game.py   # edit the DSN at the top to match your Postgres
```
