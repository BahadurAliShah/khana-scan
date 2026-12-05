# 🍛 Khana Scan

Type a **dish name** (or snap a **menu** / **dish** photo) + your **city** → get a **Halal / Doubtful (Mashbooh) / Haram** verdict with the exact ingredient behind it, questions to ask the restaurant, plus ingredients, calories, macros, allergens and an Urdu summary.
Built for Haripur Builders Hack Day · Powered by **Google Gemini** (vision + Google Search grounding + structured JSON).

## How it uses Gemini
0. **Halal check** — flags pork/lard, alcohol, gelatin, animal rennet, E120/E471/E920, non-zabiha meat abroad and disputed seafood, judged for the user's city.
1. **Vision** — reads a menu card or recognises a dish from a photo.
2. **Google Search grounding** — if the menu doesn't list ingredients, Gemini searches how the dish is typically made *in your city*.
3. **Structured JSON** — ingredients, nutrition estimate, the 14 major allergens (incl. hidden South-Asian sources like ghee, cashew paste, kasuri methi), diet flags, and an Urdu summary.
4. **Personal allergy alerts** — your saved allergies are checked by Gemini *and* re-checked in the browser.

## Run locally (no npm install needed, Node 18+)
```bash
cp .env.example .env      # then paste your key from https://aistudio.google.com/apikey
node server.js            # open http://localhost:3000
```
- Phone on the same Wi-Fi/hotspot: open the `Phone:` URL printed in the terminal.
- Backup demo without internet/quota: `npm run demo` (sample data).

## Deploy to Vercel
1. Push this folder to GitHub (`.env` is git-ignored — never commit your key).
2. vercel.com → **Add New Project** → import the repo → Framework: **Other** → Deploy.
3. Project **Settings → Environment Variables** → add `GEMINI_API_KEY` → **Redeploy**.

Or with the CLI: `npx vercel` then `npx vercel env add GEMINI_API_KEY` and `npx vercel --prod`.

## Project structure
```
api/analyze.js     Gemini call (server-side; key never reaches the browser)
public/index.html  Mobile-first UI (camera, upload, location, allergies, results)
server.js          Local dev server (same API code as Vercel)
vercel.json        Gives the API up to 60 s
```

## Safety
Nutrition and allergens are AI **estimates**. The app tells users to confirm with the restaurant if they have a serious allergy. Nothing is stored on a server; allergies stay in the browser (localStorage).
