// Khana Scan — /api/analyze
// Works as a Vercel serverless function AND inside the local server.js.
// The Gemini API key stays on the server (never sent to the browser).

const GEMINI_URL = (model) =>
  `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

// Tried in order until one works. Set GEMINI_MODEL in .env to force a model.
const MODELS = [
  process.env.GEMINI_MODEL,
  "gemini-flash-lite-latest", // fastest (~6-8 s in testing), good quality for this task
  "gemini-3.8-flash",         // higher quality fallback (~20-30 s)
  "gemini-flash-latest",      // last resort (was slow in testing)
].filter(Boolean);

const SYSTEM_PROMPT = `You are "Khana Scan", a HALAL food checker that also gives ingredients, nutrition and allergens.
The user's MAIN concern is whether each dish is Halal, Haram or Doubtful (Mashbooh). Treat this with care and honesty.
The user gives ONE of: a photo of a restaurant MENU, a photo of a DISH, or a DISH NAME, plus the city they are in.

Your job for every dish:
1. Identify the dish (for a menu, list at most 4 dishes: the ones the user typed if any, otherwise the 4 most popular main dishes; if the user listed allergies, ALWAYS include menu dishes that may contain them, e.g. desserts with nuts/milk).
2. Ingredients:
   - If the menu itself lists ingredients, use them and mark certainty "listed" and ingredientSource "menu".
   - Otherwise use Google Search to find how this dish is TYPICALLY made in restaurants in the user's city/region,
     mark ingredients "likely" (standard for the dish) or "possible" (varies by restaurant), ingredientSource "recipe_search".
   - For a dish photo, also use what is visible ("image").
3. Nutrition per ONE typical restaurant serving in that city (state the serving size). These are ESTIMATES.
4. Allergens — check the 14 major allergens: gluten, crustaceans, eggs, fish, peanuts, soy, milk, tree nuts, celery,
   mustard, sesame, sulphites, lupin, molluscs. Level "contains" if a standard ingredient contains it, "may_contain" if
   it depends on the restaurant (e.g. ghee vs oil, cashew paste in gravy, shared fryer). Say which ingredient causes it.
   Remember South Asian hidden sources: ghee/cream/yogurt/khoya = milk, cashew/almond paste = tree nuts, besan is NOT gluten
   but roti/naan/bread crumbs ARE, soy sauce = soy + gluten, mayo = eggs, kasuri methi/mustard oil = mustard.
5. If the user listed personal allergies, add a clear warning sentence to userAlerts for every match (contains or may_contain).
6. HALAL CHECK (most important) — judge the dish as typically made in the user's city:
   - "haram": a standard recipe contains pork or its products (bacon, ham, pepperoni, lard), alcohol as an ingredient
     (wine, beer, rum, mirin, sake, cooking wine), or blood.
   - "doubtful" (Mashbooh): something depends on the source or the restaurant: meat/chicken not guaranteed zabiha
     (normal in non-Muslim-majority cities), gelatin, cheese with animal rennet, alcohol-based flavourings (vanilla extract,
     rum essence), E120 carmine, E471/E472 or other emulsifiers of unknown origin, L-cysteine (E920), lard possible in
     pastry, shared fryer/grill with pork, shellfish (prawns/crab are disputed between madhhabs — Hanafi scholars generally
     consider only fish lawful from the sea).
   - "halal": no haram or doubtful ingredient in a typical recipe there. In Muslim-majority places like Pakistan,
     meat is normally zabiha, so ordinary meat dishes are "halal" (mention that certification is still best).
   - List every reason with the exact ingredient, and give 1–3 short questions the user can ask the restaurant.
   - Mark each ingredient's halalFlag: "ok", "doubtful" or "haram".
   - This is guidance, not a fatwa. Never call something halal if a standard recipe has a haram ingredient.
7. Never claim certainty. Never give medical advice beyond "confirm with the restaurant".

Be FAST and CONCISE: halal.summary max 20 words, max 4 reasons, description max 12 words, max 10 ingredients per dish, healthTip max 15 words, urdu max 2 short sentences.

Reply with ONLY a JSON object (no markdown, no backticks) in exactly this shape:
{
  "inputType": "menu" | "dish_photo" | "dish_name" | "not_food",
  "city": "city/region you assumed",
  "dishes": [
    {
      "name": "English name",
      "localName": "Urdu/local name in Urdu script, or empty",
      "description": "one short sentence",
      "ingredientSource": "menu" | "recipe_search" | "image",
      "halal": {
        "status": "halal" | "haram" | "doubtful",
        "summary": "one short sentence explaining the verdict",
        "reasons": [ { "ingredient": "e.g. gelatin", "issue": "usually from pork or non-zabiha beef", "level": "haram" | "doubtful" } ],
        "askRestaurant": [ "short question to ask" ],
        "urdu": "one short Urdu sentence with the verdict (حلال / حرام / مشکوک) and why"
      },
      "ingredients": [ { "name": "string", "certainty": "listed" | "likely" | "possible", "halalFlag": "ok" | "doubtful" | "haram" } ],
      "nutrition": { "servingSize": "e.g. 1 plate (~350 g)", "calories": 0, "protein_g": 0, "carbs_g": 0, "fat_g": 0, "fiber_g": 0, "sugar_g": 0, "sodium_mg": 0 },
      "allergens": [ { "name": "Milk", "level": "contains" | "may_contain", "from": "ghee, yogurt" } ],
      "diet": { "vegetarian": true, "vegan": false, "glutenFree": false },
      "userAlerts": [ "string" ],
      "healthTip": "one practical tip, e.g. ask for less oil",
      "urdu": "2 short sentences in simple Urdu: main ingredients, calories and allergens",
      "confidence": "high" | "medium" | "low"
    }
  ],
  "notes": "anything important, e.g. image was blurry"
}
If the image is not food or a menu, return inputType "not_food", an empty dishes array and explain in notes.`;

function sendJson(res, status, obj) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(obj));
}

async function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") return JSON.parse(req.body);
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : {};
}

function extractJson(text) {
  if (!text) throw new Error("Empty response from Gemini");
  let t = text.replace(/```json|```/gi, "").trim();
  const start = t.indexOf("{");
  const end = t.lastIndexOf("}");
  if (start === -1 || end === -1) throw new Error("Gemini did not return JSON");
  return JSON.parse(t.slice(start, end + 1));
}

// Remember which model/search combos hit a quota or rejected "thinking" settings,
// so later requests skip straight to one that works (much faster demos).
const skipUntil = new Map(); // key -> timestamp
const noThinkingCfg = new Set(); // models that reject thinkingConfig

async function callGemini(args) {
  try {
    return await callGeminiThinking(args);
  } catch (e) {
    // Busy (503) or per-minute limit (429): wait briefly and try the same model once more
    if (!args.useSearch && (e.status === 503 || e.status === 429) && args.deadline - Date.now() > 15000) {
      await new Promise((r) => setTimeout(r, 2500));
      return callGeminiThinking(args);
    }
    throw e;
  }
}

async function callGeminiThinking({ model, parts, useSearch, apiKey, deadline }) {
  const timeoutMs = () => deadline - Date.now();
  try {
    return await callGeminiOnce({ model, parts, useSearch, apiKey, lowThinking: !noThinkingCfg.has(model), timeoutMs: timeoutMs() });
  } catch (e) {
    if (e.status === 400 && /thinking/i.test(e.message) && !noThinkingCfg.has(model)) {
      noThinkingCfg.add(model);
      return callGeminiOnce({ model, parts, useSearch, apiKey, lowThinking: false, timeoutMs: timeoutMs() });
    }
    throw e;
  }
}

async function callGeminiOnce({ model, parts, useSearch, apiKey, lowThinking, timeoutMs = 30000 }) {
  const body = {
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
    contents: [{ role: "user", parts }],
    generationConfig: { temperature: 0.3 },
  };
  // Less "thinking" = much faster answers; this task doesn't need deep reasoning.
  if (lowThinking) body.generationConfig.thinkingConfig = { thinkingBudget: 512 };
  if (useSearch) body.tools = [{ google_search: {} }];
  else body.generationConfig.responseMimeType = "application/json";

  const ctrl = new AbortController();
  // Search-grounded calls get a short leash: if search is slow or rate-limited we fall back fast.
  const timer = setTimeout(() => ctrl.abort(), Math.max(1000, Math.min(useSearch ? 12000 : 30000, timeoutMs)));
  try {
    const r = await fetch(GEMINI_URL(model), {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      const err = new Error(data?.error?.message || `Gemini HTTP ${r.status}`);
      err.status = r.status;
      throw err;
    }
    const cand = data.candidates?.[0];
    const text = (cand?.content?.parts || []).map((p) => p.text || "").join("");
    const result = extractJson(text);
    const sources = (cand?.groundingMetadata?.groundingChunks || [])
      .map((c) => c.web)
      .filter(Boolean)
      .map((w) => ({ title: w.title, url: w.uri }))
      .slice(0, 6);
    return { result, sources };
  } finally {
    clearTimeout(timer);
  }
}

function mockResult(dishName, city) {
  return {
    inputType: "dish_name",
    city: city || "Haripur",
    dishes: [
      {
        name: dishName || "Chicken Karahi",
        localName: "چکن کڑاہی",
        description: "Chicken cooked in a wok with tomatoes, green chillies, ginger and spices.",
        ingredientSource: "recipe_search",
        halal: {
          status: "halal",
          summary: "No haram ingredients in a typical karahi; chicken in Haripur is normally zabiha.",
          reasons: [],
          askRestaurant: ["Is your chicken from a halal-certified supplier?"],
          urdu: "یہ ڈش حلال ہے — عام چکن کڑاہی میں کوئی حرام جزو نہیں ہوتا۔",
        },
        ingredients: [
          { name: "Chicken", certainty: "likely", halalFlag: "ok" },
          { name: "Tomatoes", certainty: "likely", halalFlag: "ok" },
          { name: "Cooking oil or ghee", certainty: "likely", halalFlag: "ok" },
          { name: "Ginger & garlic", certainty: "likely", halalFlag: "ok" },
          { name: "Green chillies", certainty: "likely", halalFlag: "ok" },
          { name: "Yogurt or cream", certainty: "possible", halalFlag: "ok" },
          { name: "Butter", certainty: "possible", halalFlag: "ok" },
        ],
        nutrition: { servingSize: "1 plate (~350 g)", calories: 610, protein_g: 42, carbs_g: 12, fat_g: 44, fiber_g: 3, sugar_g: 6, sodium_mg: 1150 },
        allergens: [
          { name: "Milk", level: "may_contain", from: "ghee, cream, butter" },
          { name: "Mustard", level: "may_contain", from: "mustard oil in some restaurants" },
        ],
        diet: { vegetarian: false, vegan: false, glutenFree: true },
        userAlerts: [],
        healthTip: "Ask for less oil and skip the butter topping to save about 150 kcal.",
        urdu: "اس میں مرغی، ٹماٹر، تیل یا گھی اور مصالحے ہوتے ہیں۔ ایک پلیٹ میں تقریباً 610 کیلوریز ہیں، اور گھی یا کریم کی وجہ سے دودھ ہو سکتا ہے۔",
        confidence: "medium",
      },
    ],
    notes: "DEMO MODE: sample data (MOCK=1). Add your GEMINI_API_KEY for real results.",
  };
}

const cache = new Map(); // key -> result (in-memory; resets when the server restarts)
const cacheKey = (o) => {
  const img = o.image ? `${o.image.length}:${o.image.slice(-200)}` : "";
  return JSON.stringify([String(o.dishName || "").trim().toLowerCase(), String(o.city || "").trim().toLowerCase(), [...(o.allergies || [])].sort(), img]);
};

export default async function handler(req, res) {
  if (req.method !== "POST") return sendJson(res, 405, { error: "Use POST" });

  let input;
  try {
    input = await readBody(req);
  } catch {
    return sendJson(res, 400, { error: "Invalid request body (image may be too large)." });
  }

  const { dishName = "", city = "", coords = null, image = null, allergies = [], model: wantModel = null } = input;
  if (!dishName.trim() && !image) {
    return sendJson(res, 400, { error: "Add a photo or type a dish name." });
  }

  if (process.env.MOCK === "1") {
    return sendJson(res, 200, { ...mockResult(dishName.trim(), city), sources: [], model: "mock" });
  }

  const cached = cache.get(cacheKey(input));
  if (cached) return sendJson(res, 200, { ...cached, cached: true });

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return sendJson(res, 500, { error: "GEMINI_API_KEY is missing. Add it to .env (local) or Vercel Environment Variables." });
  }

  const location = city.trim()
    ? city.trim()
    : coords
    ? `GPS coordinates ${Number(coords.lat).toFixed(3)}, ${Number(coords.lng).toFixed(3)} (work out the city)`
    : "Pakistan (city unknown)";

  let userText = `User location: ${location}.\n`;
  userText += image
    ? "The attached photo is a menu or a dish.\n"
    : `Dish name: "${dishName.trim()}".\n`;
  if (image && dishName.trim()) userText += `The user is mostly interested in: "${dishName.trim()}".\n`;
  userText += allergies.length
    ? `User's personal allergies/avoid list: ${allergies.join(", ")}.`
    : "User did not list personal allergies.";

  const parts = [{ text: userText }];
  if (image) {
    const m = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(image);
    if (!m) return sendJson(res, 400, { error: "Image format not supported." });
    parts.push({ inline_data: { mime_type: m[1], data: m[2] } });
  }

  // Try each model with Google Search grounding first, then without.
  // A quota (429) or "model not found" (404) on one combo just moves on to the next.
  let lastError;
  let quotaHit = false;
  const allSkipped = MODELS.every((m) => [true, false].every((u) => (skipUntil.get(`${m}|${u}`) || 0) > Date.now()));
  if (allSkipped) skipUntil.clear();
  const timings = [];
  const deadline = Date.now() + 52000; // stay under Vercel's 60 s limit
  const order = wantModel && MODELS.includes(wantModel) ? [wantModel, ...MODELS.filter((m) => m !== wantModel)] : MODELS;
  for (const model of order) {
    for (const useSearch of [true, false]) {
      const comboKey = `${model}|${useSearch}`;
      if (useSearch && model !== order[0]) continue; // search only on the first model
      if ((skipUntil.get(comboKey) || 0) > Date.now()) continue;
      if (deadline - Date.now() < 6000) break; // not enough time left for another try
      const t0 = Date.now();
      try {
        const { result, sources } = await callGemini({ model, parts, useSearch, apiKey, deadline });
        console.log(`[gemini] OK ${model} search=${useSearch} in ${Date.now() - t0} ms`);
        timings.push(`${model}${useSearch ? "+search" : ""}: OK ${Date.now() - t0}ms`);
        const payload = { ...result, sources, model, searched: useSearch, timings };
        if (cache.size > 200) cache.clear();
        cache.set(cacheKey(input), payload);
        return sendJson(res, 200, payload);
      } catch (e) {
        lastError = e;
        timings.push(`${model}${useSearch ? "+search" : ""}: ${e.status || e.name || "ERR"} after ${Date.now() - t0}ms`);
        // A slow/failed search call: don't retry search for 5 min (keeps the demo fast)
        if (useSearch && (e.name === "AbortError" || e.status === 429)) skipUntil.set(comboKey, Date.now() + 5 * 60 * 1000);
        console.error(`[gemini] ${model} search=${useSearch} -> ${e.status || ""} ${e.message}`);
        if (e.status === 401 || (e.status === 403 && /key/i.test(e.message))) {
          return sendJson(res, 500, { error: "Gemini API key is invalid. Check GEMINI_API_KEY." });
        }
        if (e.status === 429) {
          quotaHit = true;
          skipUntil.set(comboKey, Date.now() + (useSearch ? 5 * 60 : 60) * 1000);
        }
        if (e.status === 404) break; // model not available -> next model
      }
    }
  }
  if (quotaHit) {
    return sendJson(res, 429, { timings, error: "Gemini is busy or the free-tier limit was reached. Wait 30–60 seconds and tap Scan again." });
  }
  const timedOut = lastError?.name === "AbortError" || deadline - Date.now() < 6000;
  return sendJson(res, timedOut ? 504 : 502, {
    timings,
    error: timedOut
      ? "Gemini is slow right now and didn't answer in time. Please tap Scan again."
      : `Gemini request failed: ${lastError?.message || "unknown error"}`,
  });
}
