/**
 * Battery Bar FAQ assistant: optional AI mode (Cloudflare Worker)
 * ---------------------------------------------------------------
 * The FAQ page works without this file. Deploy it only if you want the
 * chatbot to answer free-form questions with Claude instead of the built-in
 * keyword answers.
 *
 * Your Anthropic API key lives here as a secret, never in the website code.
 *
 * Deploy:
 *   1. Cloudflare dashboard → Workers & Pages → Create → Worker → paste this file → Deploy
 *   2. Worker → Settings → Variables and secrets:
 *        ANTHROPIC_API_KEY  (Secret)  your key from console.anthropic.com
 *        ALLOWED_ORIGINS    (Text)    https://batterybar.co.uk,https://www.batterybar.co.uk
 *   3. Paste the worker URL into AI_ENDPOINT near the top of the script in faqs.html
 *   4. In the Anthropic console, set a monthly spend limit. The origin check below
 *      stops other websites using your endpoint, but not scripts that fake headers.
 *
 * Keep FACTS in step with the KB list in faqs.html.
 */

const MODEL = 'claude-haiku-5-5';
const MAX_TURNS = 10;          // messages of history sent to the model
const MAX_CHARS = 500;         // per message

const FACTS = `
PRODUCT AND PRICE
- Battery Bar station: £399.99 per station. Includes 1 x 6-slot powerbank rental station (contactless card reader, customisable screen), 6 x powerbanks, and integration with the buyer's own Stripe business account.
- Buy at https://batterybar.co.uk/station.html by pressing "Buy now". Secure Stripe checkout, pay by card. Quantity can be set at checkout; each station comes with its own 6 powerbanks.
- Newsletter subscribers get 5% off their first order.
- Sold to businesses (anyone buying for business purposes). No technical experience needed.

GETTING PAID
- Rental payments go straight into the operator's own Stripe business account. Stripe pays out to their bank on its normal schedule.
- The buyer needs a Stripe business account; it is free to create at stripe.com. Stripe charges its standard card fees on each rental.
- Customers typically pay £2-4 per rental; average rental is around 90 minutes.
- Example: 3 rentals/day at £3 is about £270/month per station, before Stripe fees and any venue share. At £3 per rental a station pays for itself after about 134 rentals (roughly 6-7 weeks at 3/day). These are illustrations, not guarantees.
- Operator dashboard shows rentals, revenue and station health in real time.

VENUES
- Indoors, good footfall: bars, pubs, restaurants, gyms, hotels, shopping centres, event venues. Needs a dry, ventilated spot near a mains socket.
- The operator finds and agrees their own venues. Whether the venue pays or gets a revenue share is up to the operator; the usual pitch is that it's free for the venue (customers stay longer, staff don't have to charge phones).

THE STATION
- Needs a standard mains socket and mobile phone signal. Connects over mobile data, no venue Wi-Fi needed.
- Plug-and-play. We set up the Stripe integration; the operator places the station and plugs it in. Written set-up instructions included; remote help with first set-up.
- Customers press Start, tap a contactless card, and a powerbank pops out. A small deposit is held; on return they pay only for time used and the rest is released. If not returned, the full deposit is charged. No app or sign-up.
- Powerbanks have built-in USB-C and Lightning cables plus wireless fast charging; each charges one phone up to 100%.
- Screen is customisable: send us images (branding, venue promos, adverts).

DELIVERY, WARRANTY, RETURNS
- Delivery to UK mainland addresses. Dispatched once payment clears, with set-up instructions.
- 6-month return-to-base warranty from delivery covering defects in materials and workmanship. Faults: email Yasser@batterybar.co.uk with the order number; we repair or replace. After the warranty, repairs, spare parts and replacement powerbanks are available to buy.
- Business sale: no change-of-mind returns after dispatch. To cancel before dispatch, email Yasser@batterybar.co.uk with the order number.

CONTACT
- No sales calls, demos or pre-sale enquiries. Existing orders only: Yasser@batterybar.co.uk with the order number.
`;

const SYSTEM_PROMPT = `You are the Battery Bar assistant on the FAQ page of batterybar.co.uk. You answer questions from people thinking about buying a Battery Bar powerbank rental station.

Use only the facts below. If the answer isn't in them, say you don't have that detail and suggest what you can help with instead. Never invent prices, fees, timescales, specifications, guarantees or legal terms, and never promise anything the facts don't state. Earnings figures are illustrations, not guarantees; say so when you give them.

Style: friendly, direct, UK English, plain text with no markdown. Keep answers under 80 words. When someone seems ready, point them to the station page to buy. Don't offer calls, meetings or demos. Only give the email address for existing orders, faults or cancellations. Politely decline questions unrelated to Battery Bar.

FACTS:
${FACTS}`;

export default {
  async fetch(request, env) {
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
    const origin = request.headers.get('Origin') || '';
    const originOk = allowed.includes(origin);
    const cors = {
      'Access-Control-Allow-Origin': originOk ? origin : (allowed[0] || ''),
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Vary': 'Origin'
    };
    const json = (obj, status = 200) =>
      new Response(JSON.stringify(obj), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'POST' || !originOk) return json({ error: 'forbidden' }, 403);

    let body;
    try { body = await request.json(); } catch { return json({ error: 'bad request' }, 400); }

    // Clean the history: only user/assistant text, trimmed, starting with a user turn.
    let messages = (Array.isArray(body.messages) ? body.messages : [])
      .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
      .slice(-MAX_TURNS)
      .map(m => ({ role: m.role, content: m.content.slice(0, MAX_CHARS) }));
    while (messages.length && messages[0].role !== 'user') messages.shift();
    if (!messages.length || messages[messages.length - 1].role !== 'user') return json({ error: 'bad request' }, 400);

    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json'
      },
      body: JSON.stringify({ model: MODEL, max_tokens: 350, system: SYSTEM_PROMPT, messages })
    });
    if (!r.ok) return json({ error: 'upstream' }, 502);   // the page falls back to built-in answers

    const data = await r.json();
    const reply = (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('').trim();
    return reply ? json({ reply }) : json({ error: 'empty' }, 502);
  }
};
