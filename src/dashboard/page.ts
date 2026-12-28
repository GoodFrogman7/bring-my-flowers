import { MAX_HISTORY_CHARS, MAX_HISTORY_QUESTIONS, MAX_QUESTION_CHARS } from '../business/ownerChatLimits';

/**
 * Owner console, WhatsApp link page and sign-in page. Each is inline HTML, CSS
 * and JS so business mode needs no static build step.
 */
export const DASHBOARD_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#0f1714">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/icon.svg">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="BMF">
<title>Bring My Flowers — Owner Console</title>
<style>
  :root {
    --ink: #0f1714;
    --ink-2: #1e2b26;
    --ink-soft: #4a5c55;
    --muted: #7a8f86;
    --paper: #f4f7f5;
    --paper-2: #e8eeea;
    --white: #ffffff;
    --line: rgba(15, 23, 20, 0.08);
    --brand: #1a2e28;
    --accent: #c45c6a;
    --accent-2: #d4727f;
    --gold: #b8956c;
    --ok: #2a7a5a;
    --ok-bg: #e6f4ed;
    --warn: #9b3a3a;
    --warn-bg: #fceeee;
    --shadow-sm: 0 2px 8px rgba(15,23,20,0.04);
    --shadow: 0 20px 60px rgba(15,23,20,0.08);
    --shadow-lg: 0 32px 80px rgba(15,23,20,0.12);
    --radius: 18px;
    --serif: "Instrument Serif", Georgia, serif;
    --sans: "DM Sans", system-ui, sans-serif;
  }
  * { box-sizing: border-box; }
  html { scroll-behavior: smooth; }
  body {
    margin: 0; min-height: 100vh; color: var(--ink);
    font-family: var(--sans); font-size: 15px; line-height: 1.55;
    background: var(--paper);
    background-image:
      radial-gradient(ellipse 80% 50% at 0% -10%, rgba(196,92,106,0.09), transparent),
      radial-gradient(ellipse 60% 40% at 100% 0%, rgba(184,149,106,0.08), transparent);
  }
  #status-banner {
    display: none; padding: 11px 28px; font-size: 13px; font-weight: 500;
    background: var(--warn-bg); color: var(--warn); border-bottom: 1px solid rgba(155,58,58,0.12);
  }
  #status-banner.ok { background: var(--ok-bg); color: var(--ok); border-color: rgba(42,122,90,0.15); }

  .topbar {
    position: sticky; top: 0; z-index: 40;
    display: flex; align-items: center; justify-content: space-between; gap: 16px;
    padding: 14px 28px; background: rgba(244,247,245,0.82);
    backdrop-filter: blur(16px); border-bottom: 1px solid var(--line);
  }
  .topbar-brand { display: flex; align-items: center; gap: 12px; }
  .topbar-mark {
    width: 36px; height: 36px; border-radius: 10px;
    background: linear-gradient(145deg, var(--brand), #2a4239);
    display: grid; place-items: center; box-shadow: var(--shadow-sm);
  }
  .topbar-mark svg { width: 18px; height: 18px; }
  .topbar-title { font-family: var(--serif); font-size: 1.15rem; font-weight: 400; letter-spacing: -0.01em; }
  .topbar-pills { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  .pill {
    display: inline-flex; align-items: center; gap: 6px;
    font-size: 11px; font-weight: 600; letter-spacing: 0.04em;
    padding: 6px 12px; border-radius: 999px; border: 1px solid var(--line);
    background: var(--white); color: var(--ink-soft);
  }
  .pill .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--muted); }
  .pill.ok .dot { background: var(--ok); box-shadow: 0 0 8px rgba(42,122,90,0.5); }
  .pill.warn .dot { background: var(--warn); }
  .pill.ai { border-color: rgba(196,92,106,0.2); color: var(--accent); }

  .shell { max-width: 1240px; margin: 0 auto; padding: 32px 28px 120px; }

  .hero-grid {
    display: grid; grid-template-columns: 1.05fr 0.95fr; gap: 24px;
    margin-bottom: 32px; animation: fadeUp 0.6s ease both;
  }
  @media (max-width: 960px) { .hero-grid { grid-template-columns: 1fr; } }
  .hero-copy .eyebrow {
    font-size: 11px; letter-spacing: 0.2em; text-transform: uppercase;
    color: var(--gold); font-weight: 600; margin-bottom: 12px;
  }
  .hero-copy h1 {
    font-family: var(--serif); font-size: clamp(2.2rem, 4.5vw, 3.2rem);
    font-weight: 400; line-height: 1.05; letter-spacing: -0.03em; margin: 0 0 14px;
  }
  .hero-copy .lead { color: var(--muted); font-size: 16px; max-width: 38ch; font-weight: 400; margin-bottom: 20px; }
  .hero-stats { display: flex; gap: 24px; flex-wrap: wrap; }
  .hero-stat .num { font-family: var(--serif); font-size: 1.75rem; color: var(--brand); line-height: 1; }
  .hero-stat .lbl { font-size: 11px; color: var(--muted); letter-spacing: 0.08em; text-transform: uppercase; margin-top: 4px; }

  .pulse-card {
    background: linear-gradient(155deg, var(--ink) 0%, var(--ink-2) 100%);
    border-radius: calc(var(--radius) + 4px); padding: 28px 28px 24px;
    color: #eef5f1; box-shadow: var(--shadow-lg);
    position: relative; overflow: hidden;
  }
  .pulse-card::before {
    content: ""; position: absolute; top: -40%; right: -20%;
    width: 280px; height: 280px; border-radius: 50%;
    background: radial-gradient(circle, rgba(196,92,106,0.25), transparent 70%);
  }
  .pulse-card .label {
    font-size: 11px; letter-spacing: 0.16em; text-transform: uppercase;
    color: rgba(238,245,241,0.55); font-weight: 600; position: relative;
  }
  .pulse-card .big {
    font-family: var(--serif); font-size: 3.5rem; font-weight: 400;
    line-height: 1; margin: 8px 0 4px; position: relative; letter-spacing: -0.03em;
  }
  .pulse-card .sub { font-size: 14px; color: rgba(238,245,241,0.65); position: relative; margin-bottom: 20px; }
  .pulse-metrics { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; position: relative; }
  .pulse-metric {
    background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.08);
    border-radius: 12px; padding: 12px 14px;
  }
  .pulse-metric .v { font-size: 1.25rem; font-weight: 600; font-variant-numeric: tabular-nums; }
  .pulse-metric .l { font-size: 10px; letter-spacing: 0.1em; text-transform: uppercase; color: rgba(238,245,241,0.5); margin-top: 2px; }
  .zone-bars { margin-top: 18px; position: relative; }
  .zone-bars .title { font-size: 10px; letter-spacing: 0.12em; text-transform: uppercase; color: rgba(238,245,241,0.45); margin-bottom: 10px; }
  .zone-row { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; font-size: 12px; }
  .zone-row .name { width: 72px; color: rgba(238,245,241,0.7); flex-shrink: 0; }
  .zone-row .bar-wrap { flex: 1; height: 6px; background: rgba(255,255,255,0.08); border-radius: 999px; overflow: hidden; }
  .zone-row .bar { height: 100%; background: linear-gradient(90deg, var(--accent-2), var(--gold)); border-radius: 999px; transition: width 0.6s ease; }
  .zone-row .count { width: 28px; text-align: right; color: rgba(238,245,241,0.6); font-variant-numeric: tabular-nums; }

  nav.tabs {
    display: flex; gap: 2px; padding: 5px; margin-bottom: 28px;
    background: var(--white); border: 1px solid var(--line);
    border-radius: 14px; box-shadow: var(--shadow-sm);
    animation: fadeUp 0.65s ease 0.05s both;
  }
  nav.tabs button {
    flex: 1; min-width: 0; appearance: none; border: 0; background: transparent;
    font-family: var(--sans); font-size: 13px; font-weight: 500; color: var(--muted);
    padding: 12px 10px; border-radius: 10px; cursor: pointer; transition: all 0.2s;
  }
  nav.tabs button:hover { color: var(--ink); background: var(--paper); }
  nav.tabs button.active { background: var(--brand); color: #f4faf7; box-shadow: var(--shadow-sm); }
  nav.tabs button .badge {
    background: var(--accent); color: #fff; border-radius: 999px;
    font-size: 10px; padding: 1px 6px; margin-left: 4px; font-weight: 700;
  }

  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 14px; }
  .card {
    background: var(--white); border: 1px solid var(--line); border-radius: var(--radius);
    padding: 18px 18px 16px; box-shadow: var(--shadow-sm);
    transition: transform 0.2s, box-shadow 0.2s; position: relative; overflow: hidden;
  }
  .card::before {
    content: ""; position: absolute; left: 0; top: 0; bottom: 0; width: 3px;
    background: var(--card-accent, var(--brand)); opacity: 0.85;
  }
  .card:hover { transform: translateY(-2px); box-shadow: var(--shadow); }
  .card .icon { font-size: 18px; margin-bottom: 10px; opacity: 0.85; }
  .card .label {
    font-size: 10px; letter-spacing: 0.14em; text-transform: uppercase;
    color: var(--muted); font-weight: 600;
  }
  .card .value {
    font-family: var(--serif); font-size: 2.1rem; font-weight: 400;
    margin-top: 4px; color: var(--brand); letter-spacing: -0.02em; line-height: 1.1;
  }
  .card .hint { color: var(--muted); font-size: 12px; margin-top: 6px; font-weight: 400; }

  h2 {
    font-family: var(--serif); font-size: 1.5rem; font-weight: 400;
    margin: 28px 0 14px; letter-spacing: -0.01em;
  }
  .section-head {
    display: flex; align-items: baseline; justify-content: space-between; gap: 12px; flex-wrap: wrap;
    margin: 28px 0 14px;
  }
  .section-head h2 { margin: 0; }
  .section-head .total {
    font-family: var(--serif); font-size: 1.35rem; color: var(--accent);
  }
  .panel {
    background: var(--white); border: 1px solid var(--line); border-radius: var(--radius);
    padding: 22px 24px; box-shadow: var(--shadow-sm);
  }
  table {
    width: 100%; border-collapse: separate; border-spacing: 0;
    background: var(--white); border: 1px solid var(--line);
    border-radius: var(--radius); overflow: hidden; box-shadow: var(--shadow-sm);
  }
  th, td { text-align: left; padding: 13px 16px; border-bottom: 1px solid var(--line); font-size: 14px; }
  th {
    background: var(--paper); color: var(--ink-soft); font-size: 10px;
    text-transform: uppercase; letter-spacing: 0.12em; font-weight: 600;
    position: sticky; top: 0;
  }
  tr:last-child td { border-bottom: none; }
  tbody tr { transition: background 0.15s; }
  tbody tr:hover td { background: rgba(26,46,40,0.02); }
  .money { font-variant-numeric: tabular-nums; font-weight: 600; color: var(--brand); }
  .zone-tag {
    display: inline-block; font-size: 11px; font-weight: 600; padding: 3px 8px;
    border-radius: 6px; background: var(--paper-2); color: var(--ink-soft);
  }

  .review-item {
    background: var(--white); border: 1px solid var(--line); border-radius: var(--radius);
    padding: 18px 20px; margin-bottom: 12px; box-shadow: var(--shadow-sm);
  }
  .review-item pre {
    white-space: pre-wrap; font-family: inherit; margin: 10px 0 14px;
    background: var(--paper); border-radius: 10px; padding: 12px 14px; font-size: 14px;
  }
  .review-item .meta { color: var(--muted); font-size: 12px; }
  .review-item label { display: block; margin: 12px 0 5px; font-size: 13px; font-weight: 600; }
  .review-item textarea, .review-item input { width: 100%; box-sizing: border-box; font: inherit; padding: 10px; border: 1px solid var(--line); border-radius: 8px; }
  .review-item textarea { min-height: 75px; resize: vertical; }
  .review-item .resolution-error { color: var(--warn); font-size: 13px; }
  .review-item .reason {
    background: #faf6f0; border: 1px solid rgba(184,149,106,0.2);
    border-radius: 10px; padding: 10px 14px; margin: 10px 0; font-size: 13px;
  }

  button.action, a.action {
    font-family: var(--sans); font-size: 13px; font-weight: 600;
    padding: 12px 20px; border-radius: 12px; border: none; cursor: pointer;
    background: var(--brand); color: #f4faf7; text-decoration: none;
    display: inline-flex; align-items: center; gap: 8px;
    box-shadow: 0 8px 24px rgba(26,46,40,0.18); transition: transform 0.15s, box-shadow 0.15s;
  }
  button.action:hover, a.action:hover { transform: translateY(-1px); box-shadow: 0 12px 32px rgba(26,46,40,0.22); }
  button.action.secondary, a.action.secondary {
    background: var(--white); color: var(--ink); border: 1px solid var(--line); box-shadow: none;
  }
  button.action.accent {
    background: linear-gradient(135deg, var(--accent-2), var(--accent));
    box-shadow: 0 8px 24px rgba(196,92,106,0.25);
  }
  .toolbar { display: flex; gap: 10px; align-items: center; margin: 20px 0; flex-wrap: wrap; }
  input[type="date"], input[type="text"], #chat-input {
    font-family: var(--sans); font-size: 14px; padding: 11px 14px;
    border: 1px solid var(--line); border-radius: 12px; background: var(--white);
  }

  #chat-log { display: flex; flex-direction: column; gap: 12px; margin-bottom: 16px; min-height: 300px; }
  .bubble {
    max-width: 78%; padding: 14px 18px; border-radius: 16px; white-space: pre-wrap;
    font-size: 14px; line-height: 1.5; animation: fadeUp 0.3s ease both; overflow-wrap: anywhere;
  }
  .bubble.you { align-self: flex-end; background: var(--brand); color: #f4faf7; border-bottom-right-radius: 4px; }
  .bubble.bot {
    align-self: flex-start; background: var(--white); border: 1px solid var(--line);
    border-bottom-left-radius: 4px; box-shadow: var(--shadow-sm);
  }
  .bubble.thinking { color: var(--muted); font-style: italic; background: transparent; border: none; box-shadow: none; }
  .bubble .action { display: block; margin-top: 10px; }
  .mode-chip { display: block; font-size: 10px; color: var(--muted); margin-top: 8px; letter-spacing: 0.06em; text-transform: uppercase; }
  .prompt-chips { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 16px; }
  .prompt-chips button {
    font-family: var(--sans); font-size: 12px; padding: 8px 14px; border-radius: 999px;
    border: 1px solid var(--line); background: var(--white); color: var(--ink-soft);
    cursor: pointer; transition: all 0.15s;
  }
  .prompt-chips button:hover { border-color: var(--accent); color: var(--accent); background: rgba(196,92,106,0.04); }

  #toast {
    display: none; position: fixed; bottom: 88px; left: 50%; transform: translateX(-50%);
    background: var(--brand); color: #fff; padding: 12px 20px; border-radius: 12px; z-index: 50;
    box-shadow: var(--shadow-lg); font-size: 13px; font-weight: 500;
  }
  #chat-form {
    display: flex; gap: 10px; position: fixed; bottom: 0; left: 0; right: 0; z-index: 30;
    background: rgba(244,247,245,0.92); backdrop-filter: blur(16px);
    border-top: 1px solid var(--line); padding: 14px 28px;
  }
  #chat-input { flex: 1; min-width: 0; resize: vertical; max-height: 20vh; }
  .empty { color: var(--muted); padding: 32px; text-align: center; font-weight: 400; }
  .hidden { display: none !important; }

  .settings-grid { display: grid; grid-template-columns: 1.1fr 0.9fr; gap: 20px; }
  @media (max-width: 860px) { .settings-grid { grid-template-columns: 1fr; } nav.tabs { flex-wrap: wrap; } nav.tabs button { flex: unset; } }
  .settings-block + .settings-block { margin-top: 16px; }
  .settings-block h3 { font-family: var(--serif); font-size: 1.2rem; font-weight: 400; margin: 0 0 10px; }
  .settings-block p, .settings-block li { color: var(--ink-soft); font-size: 14px; margin: 0 0 8px; }
  .settings-block ul { margin: 0; padding-left: 1.1rem; }
  .settings-block code, .callout code {
    font-family: ui-monospace, monospace; font-size: 12px;
    background: var(--paper-2); padding: 2px 6px; border-radius: 5px;
  }
  .callout {
    border-left: 3px solid var(--accent); background: rgba(196,92,106,0.06);
    padding: 12px 14px; border-radius: 0 12px 12px 0; margin: 12px 0; font-size: 13px;
  }
  .manual-update-panel { margin-top: 20px; border-color: rgba(42,122,90,0.22); }
  .manual-update-panel h2 { margin-top: 0; }
  .manual-update-panel p { color: var(--ink-soft); margin: 0 0 12px; }
  .manual-update-panel textarea {
    width: 100%; min-height: 150px; resize: vertical; display: block;
    font: 14px/1.5 var(--sans); color: var(--ink); background: var(--paper);
    border: 1px solid var(--line); border-radius: 12px; padding: 12px 14px;
  }
  .manual-update-panel textarea:focus { outline: 2px solid rgba(42,122,90,0.22); border-color: var(--ok); }
  .manual-update-actions { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin-top: 12px; }
  .manual-update-status { min-height: 22px; color: var(--muted); font-size: 13px; margin-top: 10px; white-space: pre-wrap; }
  .manual-update-status.ok { color: var(--ok); }
  .manual-update-status.warn { color: var(--warn); }
  .qr-panel { text-align: center; }
  .qr-frame {
    margin: 14px auto; min-height: 240px; max-width: 260px;
    display: grid; place-items: center; background: var(--paper);
    border: 1px solid var(--line); border-radius: 16px; padding: 14px;
  }
  .qr-frame img { width: 220px; height: 220px; border-radius: 8px; }
  .qr-status { font-size: 12px; color: var(--muted); margin-top: 8px; }
  .steps { counter-reset: step; list-style: none; padding: 0; margin: 16px 0 0; text-align: left; }
  .steps li {
    counter-increment: step; position: relative; padding: 10px 0 10px 36px;
    border-bottom: 1px solid var(--line); color: var(--ink-soft); font-size: 13px;
  }
  .steps li:last-child { border-bottom: none; }
  .steps li::before {
    content: counter(step); position: absolute; left: 0; top: 10px;
    width: 24px; height: 24px; border-radius: 50%; background: var(--brand); color: #fff;
    font-size: 11px; font-weight: 600; display: grid; place-items: center;
  }

  @keyframes fadeUp {
    from { opacity: 0; transform: translateY(12px); }
    to { opacity: 1; transform: translateY(0); }
  }
</style>
</head>
<body>
<div id="status-banner"></div>

<div class="topbar">
  <div class="topbar-brand">
    <div class="topbar-mark" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none"><path d="M12 3c1.8 2.8 2.2 5.2 1.2 7.1C15.4 9.4 18 9.8 20 12c-2.6.4-4.8-.2-6.4-1.5.6 2.2.2 4.6-1.6 7.5-1.8-2.9-2.2-5.3-1.6-7.5C8.8 11.8 6.6 12.4 4 12c2-2.2 4.6-2.6 6.8-1.9C9.8 8.2 10.2 5.8 12 3z" fill="#f3d9c4"/><circle cx="12" cy="11.5" r="1.6" fill="#c45c6a"/></svg>
    </div>
    <span class="topbar-title">Bring My Flowers</span>
  </div>
  <div class="topbar-pills">
    <span class="pill" id="pill-wa"><span class="dot"></span> WhatsApp</span>
    <span class="pill ai" id="pill-ai">Owner Q&amp;A</span>
    <span class="pill" id="today-label"></span>
  </div>
</div>

<div class="shell">
  <div class="hero-grid">
    <div class="hero-copy">
      <div class="eyebrow">Owner console · Gurgaon</div>
      <h1>Your shop,<br>one quiet dashboard.</h1>
      <p><a class="action" href="/prepare">Prepare and finalize delivery sheet</a></p>
      <p class="lead">Deliveries, collections, review queue, and tomorrow's sheet — without WhatsApp noise. Staff call the bot when they need it.</p>
      <div class="hero-stats">
        <div class="hero-stat"><div class="num" id="stat-customers">—</div><div class="lbl">Customers</div></div>
        <div class="hero-stat"><div class="num" id="stat-subs">—</div><div class="lbl">Active subs</div></div>
        <div class="hero-stat"><div class="num" id="stat-review">—</div><div class="lbl">Needs review</div></div>
      </div>
    </div>
    <div class="pulse-card">
      <div class="label">Tomorrow's operations</div>
      <div class="big" id="pulse-count">—</div>
      <div class="sub" id="pulse-date">Loading…</div>
      <div class="pulse-metrics">
        <div class="pulse-metric"><div class="v" id="pulse-revenue">—</div><div class="l">Revenue</div></div>
        <div class="pulse-metric"><div class="v" id="pulse-collect">—</div><div class="l">To collect</div></div>
      </div>
      <div class="zone-bars" id="pulse-zones"></div>
    </div>
  </div>

  <nav class="tabs">
    <button data-tab="home" class="active">Overview</button>
    <button data-tab="deliveries">Deliveries</button>
    <button data-tab="money">Money</button>
    <button data-tab="review">Review <span class="badge hidden" id="review-badge"></span></button>
    <button data-tab="chat">Ask the bot</button>
    <button data-tab="settings">Settings</button>
  </nav>

  <main>
    <section id="tab-home">
      <div class="cards" id="overview-cards"><div class="empty">Loading…</div></div>
      <div class="toolbar">
        <button class="action accent" id="download-sheet">Download tomorrow's sheet</button>
        <button class="action" id="export-daylist">Export for Daylist</button>
        <a class="action secondary" href="/architecture" target="_blank">System architecture</a>
      </div>
      <div class="panel manual-update-panel hidden" id="manual-updates-panel">
        <h2>Paste a staff update</h2>
        <p id="manual-updates-help">If WhatsApp is unavailable, paste the exact staff message here. The same safe parser will apply clear updates and send anything uncertain to Review.</p>
        <textarea id="manual-update-text" maxlength="12000" placeholder="Example: Hold Neeraj Rathore — payment not received"></textarea>
        <div class="manual-update-actions">
          <button class="action accent" type="button" id="apply-update">Apply this update</button>
          <button class="action secondary" type="button" id="save-update">Save for later</button>
          <button class="action secondary" type="button" id="apply-saved-updates">Apply saved updates</button>
        </div>
        <div class="manual-update-status" id="manual-update-status" aria-live="polite"></div>
      </div>
    </section>

    <section id="tab-deliveries" class="hidden">
      <div class="toolbar">
        <label for="deliveries-date">Date</label>
        <input type="date" id="deliveries-date">
        <button class="action secondary" id="deliveries-refresh">Refresh</button>
        <button class="action" id="deliveries-sheet">Export sheet</button>
      </div>
      <div id="deliveries-table"></div>
    </section>

    <section id="tab-money" class="hidden">
      <div class="section-head">
        <h2>Pending payments</h2>
        <span class="total" id="collections-total"></span>
      </div>
      <div id="collections-table"></div>
      <h2>Renewals to chase</h2>
      <div id="renewals-table"></div>
    </section>

    <section id="tab-review" class="hidden">
      <p style="color:var(--muted);margin-top:0;font-size:14px">Messages the bot refused to auto-apply. Handle in Updates or Master, then mark done.</p>
      <div id="review-list"></div>
    </section>

    <section id="tab-chat" class="hidden">
      <div class="prompt-chips">
        <button type="button" data-q="How many deliveries tomorrow?">Deliveries tomorrow</button>
        <button type="button" data-q="Who owes the most?">Top debtors</button>
        <button type="button" data-q="Pending payments summary">Collections</button>
        <button type="button" data-q="What needs review?">Review queue</button>
        <button type="button" id="new-chat" class="hidden">New chat</button>
      </div>
      <div id="chat-log" role="log" aria-label="Owner conversation" aria-live="polite">
        <div class="bubble bot" id="chat-intro">Ask about deliveries, collections, customers, or flowers to buy. To preview a staff update, type “Preview:” followed by the original message.</div>
      </div>
    </section>

    <section id="tab-settings" class="hidden">
      <div class="settings-grid">
        <div>
          <div class="panel settings-block">
            <h3 id="settings-how-title">How the WhatsApp bot works</h3>
            <p id="settings-how-copy">Listens only in the <strong>Updates</strong> group. Personal chats ignored.</p>
            <ul id="settings-how-list">
              <li>Staff posts are <strong>staged</strong> and applied overnight — no reply needed.</li>
              <li>Call the bot: <code>Bot,</code> / <code>Flower Bot,</code> / <code>BMF,</code> + question.</li>
              <li>The bot posts nothing in the WhatsApp group for now (no sheet, summary or replies). Messages are still read and stored; ask questions and get the sheet here.</li>
            </ul>
            <div class="callout" id="settings-how-callout">Nightly run saves the sheet here. All posting to the Updates group is paused until sheets reach about a 95% match. Personal owner DMs stay off (OWNER_SHEET_DM=0).</div>
          </div>
          <div class="panel settings-block">
            <h3>Owner questions (read-only)</h3>
            <p>Common questions use local business data. Optional cloud or local AI can help with unusual questions, but nothing here can change orders or payments.</p>
          </div>
        </div>
        <div>
          <div class="panel qr-panel settings-block" id="whatsapp-settings-panel">
            <h3>Link or replace WhatsApp</h3>
            <div class="qr-frame" id="settings-qr"><p class="empty" style="padding:12px">Checking…</p></div>
            <div class="qr-status" id="settings-qr-status">Starting…</div>
            <div class="toolbar" style="justify-content:center">
              <a class="action secondary" href="/link">Full link page</a>
              <button class="action" type="button" id="refresh-qr">Refresh QR</button>
            </div>
            <ol class="steps">
              <li>Only one bot window should run.</li>
              <li>Replacing a number: log out linked device on old phone.</li>
              <li>New phone: Linked Devices → scan QR.</li>
            </ol>
          </div>
        </div>
      </div>
    </section>
  </main>
</div>

<div id="toast"></div>
<form id="chat-form" class="hidden">
  <textarea id="chat-input" rows="1" maxlength="${MAX_QUESTION_CHARS}" placeholder="Ask about the business…" aria-label="Question or staff update" autocomplete="off"></textarea>
  <button class="action" id="chat-send" type="submit">Send</button>
</form>

<script>
const rupees = n => '₹' + Math.round(n).toLocaleString('en-IN');
const el = id => document.getElementById(id);
const frameNote = html => '<p class="empty" style="padding:16px;font-size:13px">' + html + '</p>';
let qrTimer = null;

function toast(msg) {
  const node = el('toast');
  node.textContent = msg;
  node.style.display = 'block';
  setTimeout(() => { node.style.display = 'none'; }, 4000);
}

function switchTab(name) {
  document.querySelectorAll('nav.tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('main > section').forEach(section => {
    section.classList.toggle('hidden', section.id !== 'tab-' + name);
  });
  el('chat-form').classList.toggle('hidden', name !== 'chat');
  if (qrTimer) { clearInterval(qrTimer); qrTimer = null; }
  if (name === 'home') loadOverview();
  if (name === 'deliveries') loadDeliveries();
  if (name === 'money') { loadCollections(); loadRenewals(); }
  if (name === 'review') loadReview();
  if (name === 'settings') { refreshQr(); qrTimer = setInterval(refreshQr, 3000); }
}
document.querySelectorAll('nav.tabs button').forEach(b => b.onclick = () => switchTab(b.dataset.tab));

document.querySelectorAll('.prompt-chips button[data-q]').forEach(btn => {
  btn.onclick = () => { el('chat-input').value = btn.dataset.q; el('chat-form').requestSubmit(); };
});

async function readError(response, fallback) {
  try { return (await response.json()).error || fallback; } catch { return fallback; }
}

async function getJson(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) throw new Error(await readError(response, 'Request failed'));
  return response.json();
}

function setManualStatus(message, kind) {
  const status = el('manual-update-status');
  status.textContent = message;
  status.className = 'manual-update-status' + (kind ? ' ' + kind : '');
}

function setManualButtons(disabled) {
  ['apply-update', 'save-update', 'apply-saved-updates'].forEach(id => { el(id).disabled = disabled; });
}

async function runManualTask(progress, failure, task) {
  setManualButtons(true);
  setManualStatus(progress);
  try {
    await task();
  } catch (error) {
    setManualStatus(error.message || failure, 'warn');
  } finally {
    setManualButtons(false);
  }
}

const escalatedCount = result => (result.escalated || []).length;
const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');

function describeRun(result) {
  const parts = [];
  if (result.processed) parts.push(plural(result.processed, 'update') + ' processed');
  else parts.push('No new updates were waiting');
  if (result.oneOffOrders) parts.push(plural(result.oneOffOrders, 'order') + ' added');
  if (result.customerUpdates) parts.push(plural(result.customerUpdates, 'subscription update'));
  if (result.autoRenewed) parts.push(plural(result.autoRenewed, 'subscription') + ' renewed');
  const escalated = escalatedCount(result);
  if (escalated) parts.push(escalated + ' sent to Review');
  return parts.join(' · ') + ". Tomorrow's sheet is ready.";
}

function showRunResult(result, doneToast) {
  const escalated = escalatedCount(result) > 0;
  setManualStatus(describeRun(result), escalated ? 'warn' : 'ok');
  toast(escalated ? 'Applied — check Review' : doneToast);
}

async function applySavedUpdates() {
  await runManualTask("Applying updates and preparing tomorrow's sheet…", 'Could not apply updates.', async () => {
    showRunResult(await getJson('/api/updates/apply', { method: 'POST' }), 'Updates applied');
    loadOverview();
  });
}

let lastAttempt;
async function submitManualUpdate(applyNow) {
  const input = el('manual-update-text');
  const text = input.value.trim();
  if (!text) {
    setManualStatus('Paste a staff update first.', 'warn');
    input.focus();
    return;
  }
  const progress = applyNow ? 'Saving and applying update…' : 'Saving update…';
  await runManualTask(progress, 'Could not save the update.', async () => {
    if (!lastAttempt || lastAttempt.text !== text) {
      lastAttempt = { text, requestId: Array.from(crypto.getRandomValues(new Uint8Array(16)),
        byte => byte.toString(16).padStart(2, '0')).join('') };
    }
    await getJson('/api/updates', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(lastAttempt)
    });
    lastAttempt = null;
    input.value = '';
    if (applyNow) {
      showRunResult(await getJson('/api/updates/apply', { method: 'POST' }), 'Update applied');
    } else {
      setManualStatus('Saved. Apply it now or leave it for the nightly run.', 'ok');
      toast('Update saved');
    }
    loadOverview();
  });
}

el('apply-update').onclick = () => submitManualUpdate(true);
el('save-update').onclick = () => submitManualUpdate(false);
el('apply-saved-updates').onclick = applySavedUpdates;

function table(headers, rows) {
  if (rows.length === 0) return '<div class="empty">Nothing here</div>';
  return '<table><thead><tr>' + headers.map(h => '<th>' + h + '</th>').join('') + '</tr></thead><tbody>' +
    rows.map(r => '<tr>' + r.map(c => '<td>' + c + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
}

function zoneBars(byZone, dark) {
  const entries = Object.entries(byZone || {}).sort((a, b) => b[1] - a[1]);
  if (entries.length === 0) return dark ? '<div class="title">No zone data</div>' : '<span class="hint">No zones</span>';
  const max = Math.max(...entries.map(e => e[1]), 1);
  if (!dark) return entries.map(([k, v]) => k + ': ' + v).join(' · ');
  return '<div class="title">By zone</div>' + entries.map(([k, v]) =>
    '<div class="zone-row"><span class="name">' + k + '</span><div class="bar-wrap"><div class="bar" style="width:' + Math.round(v / max * 100) + '%"></div></div><span class="count">' + v + '</span></div>'
  ).join('');
}

function isWhatsAppOnline(health) {
  return Boolean(health.whatsappConnected && health.linked && health.updatesGroupConfigured);
}

function applyHealth(health) {
  const banner = el('status-banner');
  const waPill = el('pill-wa');
  if (!health) {
    banner.style.display = 'none';
    return;
  }
  if (health.whatsappRequired === false) {
    waPill.className = 'pill ok';
    waPill.innerHTML = '<span class="dot"></span> Dashboard mode';
    banner.className = 'ok';
    banner.style.display = 'block';
    banner.textContent = 'Dashboard mode is active · WhatsApp is optional · Paste staff updates below';
    el('whatsapp-settings-panel').classList.add('hidden');
    el('settings-how-title').textContent = 'Daily updates';
    el('settings-how-copy').innerHTML = 'Use the dashboard as the single place to run the shop. WhatsApp can stay on the phone for normal conversations.';
    el('settings-how-list').innerHTML = "<li>Copy the exact staff update and paste it on Overview.</li><li>Click <strong>Apply this update</strong> for an immediate safe run.</li><li>Download tomorrow's sheet when you are ready.</li>";
    el('settings-how-callout').textContent = 'Clear instructions are applied automatically. Unclear ones stay in Review so a human can decide.';
    return;
  }
  const online = isWhatsAppOnline(health);
  if (online) {
    waPill.className = 'pill ok';
    waPill.innerHTML = health.phoneNumber
      ? '<span class="dot"></span> ' + String(health.phoneNumber).replace(/</g, '&lt;')
      : '<span class="dot"></span> WhatsApp online';
  } else {
    waPill.className = 'pill warn';
    waPill.innerHTML = '<span class="dot"></span> WhatsApp offline';
  }
  banner.style.display = 'block';
  if (online) {
    banner.className = 'ok';
    banner.textContent = 'All systems online · Sheets on dashboard + Updates group nightly · No personal DMs';
    return;
  }
  banner.className = '';
  const parts = [];
  if (!health.linked) parts.push('WhatsApp not linked — open Settings');
  else if (!health.whatsappConnected) parts.push('WhatsApp reconnecting…');
  if (!health.updatesGroupConfigured) parts.push('UPDATES_GROUP_JID missing');
  banner.textContent = parts.join(' · ');
}

function renderPulse(data) {
  el('pulse-count').textContent = data.tomorrow.count;
  el('pulse-date').textContent = data.tomorrow.date + ' · ' + data.tomorrow.count + ' deliveries scheduled';
  el('pulse-revenue').textContent = rupees(data.tomorrow.revenue);
  el('pulse-collect').textContent = rupees(data.tomorrow.collect);
  el('pulse-zones').innerHTML = zoneBars(data.tomorrow.byZone, true);
  el('stat-customers').textContent = (data.customerCount ?? '—').toLocaleString('en-IN');
  el('stat-subs').textContent = (data.activeSubscriptions ?? '—').toLocaleString('en-IN');
  el('stat-review').textContent = data.reviewCount;
}

async function refreshQr() {
  const frame = el('settings-qr');
  const status = el('settings-qr-status');
  try {
    const health = await getJson('/api/health');
    applyHealth(health);
    if (health.whatsappRequired === false) {
      status.textContent = 'Not needed in dashboard mode';
      frame.innerHTML = frameNote('WhatsApp is optional.<br>Use the Overview tab to paste staff updates.');
      return;
    }
    if (health.whatsappConnected && health.linked) {
      const phone = health.phoneNumber ? String(health.phoneNumber) : '';
      status.textContent = phone ? 'Connected · ' + phone : 'Connected';
      frame.innerHTML = frameNote(phone
        ? 'Linked as <strong>' + phone.replace(/</g, '&lt;') + '</strong>.<br>Log out on phone to swap numbers.'
        : 'Linked.<br>Log out on phone to swap numbers.');
      return;
    }
    status.textContent = health.linked ? 'Reconnecting…' : 'Scan with WhatsApp → Linked Devices';
    const qrRes = await fetch('/api/qr');
    frame.innerHTML = qrRes.ok
      ? '<img alt="WhatsApp QR" src="' + (await qrRes.json()).qr + '">'
      : frameNote('No QR yet — wait and Refresh.');
  } catch {
    status.textContent = 'Bot not reachable';
    frame.innerHTML = '<p class="empty">Waiting…</p>';
  }
}
el('refresh-qr').onclick = refreshQr;

async function loadOverview() {
  try {
    const data = await getJson('/api/overview');
    el('today-label').textContent = data.today.date;
    const qaMode = data.qaMode || '';
    el('pill-ai').textContent = qaMode.includes('Cloud AI')
      ? 'Cloud Q&A'
      : qaMode.includes('Ollama')
        ? 'Local Q&A'
        : 'Read-only Q&A';
    applyHealth(data.health);
    el('manual-updates-panel').classList.toggle('hidden', !data.manualUpdatesEnabled);
    if (data.inputMode === 'dashboard') {
      el('manual-updates-help').textContent = 'Copy the exact staff message and paste it here. Clear updates apply safely; anything uncertain goes to Review for a human decision.';
    }
    renderPulse(data);
    const cards = [
      ['◆', 'var(--brand)', 'Deliveries today', data.today.count, zoneBars(data.today.byZone, false)],
      ['◇', 'var(--accent)', 'Deliveries tomorrow', data.tomorrow.count, rupees(data.tomorrow.revenue) + ' revenue'],
      ['₹', 'var(--gold)', 'Pending collections', rupees(data.pendingCollections), 'across active subs'],
      ['↻', 'var(--ok)', 'Renewals due', data.renewalsDue, 'cycles to chase'],
      ['⚑', 'var(--accent-2)', 'Needs review', data.reviewCount, 'unclear group messages'],
      ['◷', 'var(--ink-soft)', 'Staged updates', data.stagedUpdates, 'awaiting nightly run']
    ];
    el('overview-cards').innerHTML = cards.map(([icon, accent, label, value, hint]) =>
      '<div class="card" style="--card-accent:' + accent + '">' +
        '<div class="icon">' + icon + '</div>' +
        '<div class="label">' + label + '</div>' +
        '<div class="value">' + value + '</div>' +
        '<div class="hint">' + hint + '</div></div>'
    ).join('');
    const badge = el('review-badge');
    badge.textContent = data.reviewCount;
    badge.classList.toggle('hidden', data.reviewCount === 0);
  } catch { el('overview-cards').innerHTML = '<div class="empty">Could not load — is the bot running?</div>'; }
}

async function loadDeliveries() {
  try {
    const date = el('deliveries-date').value;
    const data = await getJson('/api/deliveries' + (date ? '?date=' + date : ''));
    if (!el('deliveries-date').value) el('deliveries-date').value = data.date;
    el('deliveries-table').innerHTML = table(
      ['ID', 'Customer', 'Zone', 'Time', 'Package', 'Revenue', 'Collect'],
      data.deliveries.map(d => [d.id, d.name, '<span class="zone-tag">' + d.zone + '</span>',
        d.timeSlot || '—', d.package,
        '<span class="money">' + rupees(d.revenue) + '</span>',
        d.collect ? '<span class="money">' + rupees(d.collect) + '</span>' : '—'])
    );
  } catch (e) { el('deliveries-table').innerHTML = '<div class="empty">' + (e.message || 'Failed to load') + '</div>'; }
}
el('deliveries-refresh').onclick = loadDeliveries;

async function downloadSheet(date) {
  try {
    const response = await fetch('/api/sheet' + (date ? '?date=' + encodeURIComponent(date) : ''));
    if (!response.ok) {
      toast(await readError(response, 'Sheet download failed'));
      return;
    }
    const blob = await response.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'del-sheet-' + (date || 'tomorrow') + '.xlsx';
    a.click();
    toast('Sheet downloaded');
  } catch (e) { toast(e.message || 'Download failed'); }
}
el('deliveries-sheet').onclick = () => downloadSheet(el('deliveries-date').value);
el('download-sheet').onclick = () => downloadSheet('');
el('export-daylist').onclick = async () => {
  const code = prompt('Paste the code from your saved business in Daylist → Operations.')?.trim();
  if (!code) return;
  if (!/^DL1:[a-f0-9-]{36}:.+$/.test(code)) return toast('Copy the full code from Daylist.');
  if (!confirm('Export owner records for ' + code.slice(41) + '? Check that this is the correct business. This private, unencrypted file includes names, IDs, subscriptions, balances and plans. Keep it outside cloud sync.')) return;
  const button = el('export-daylist');
  button.disabled = true;
  try {
    const response = await fetch('/api/daylist/export', {method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({code,confirmed:true}),redirect:'error'});
    if(!response.ok) return toast(await readError(response,'Daylist export failed'));
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href=url;
    link.download='PRIVATE-daylist-operations.json';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(url),3000);
    toast('Open this file in Daylist → Operations.');
  } catch { toast('Daylist export failed. Check the local console.'); }
  finally { button.disabled=false; }
};

async function loadCollections() {
  const data = await getJson('/api/collections');
  el('collections-total').textContent = data.total ? rupees(data.total) + ' outstanding' : '';
  el('collections-table').innerHTML = table(
    ['Customer', 'Zone', 'Phone', 'Owes'],
    data.debtors.map(d => ['#' + d.id + ' ' + d.name, d.zone, d.phones,
      '<span class="money">' + rupees(d.owed) + '</span>'])
  );
}

async function loadRenewals() {
  const data = await getJson('/api/renewals');
  el('renewals-table').innerHTML = table(
    ['Customer', 'Package', 'Amount', 'Last delivery', 'Days ago'],
    data.renewals.map(r => ['#' + r.customerId + ' ' + r.name, r.packageName,
      '<span class="money">' + rupees(r.packAmount) + '</span>', r.lastDelivery, r.daysSince])
  );
}

async function loadReview() {
  const data = await getJson('/api/review');
  if (data.items.length === 0) {
    el('review-list').innerHTML = '<div class="empty">All clear</div>';
    return;
  }
  el('review-list').innerHTML = data.items.map(item =>
    '<div class="review-item" id="review-' + item.id + '">' +
      '<div class="meta">' + reviewText(item.participant) + ' · ' + reviewText(item.received_at || item.created_at) + ' · ' + reviewText(item.classification) + '</div>' +
      '<div class="reason"><strong>Why:</strong> ' + reviewText(item.escalation_reason || 'Needs review') +
        '<br><strong>Action:</strong> ' + reviewText(item.suggestedAction) + '</div>' +
      '<pre>' + reviewText(item.message_text) + '</pre>' +
      '<form data-review-id="' + item.id + '">' +
        '<label for="review-reason-' + item.id + '">What resolved this update?</label>' +
        '<textarea id="review-reason-' + item.id + '" maxlength="1000" required placeholder="Describe what was checked and the decision made"></textarea>' +
        '<label for="review-source-' + item.id + '">Checked source reference</label>' +
        '<input id="review-source-' + item.id + '" maxlength="1000" required value="' + reviewText(item.external_message_id || ('Message #' + item.message_id)) + '" placeholder="Message ID, workbook version, or other evidence reference">' +
        '<p class="meta">Saving a resolution records your decision. It does not change an order, delivery or payment.</p>' +
        '<p class="resolution-error" id="review-error-' + item.id + '" role="alert"></p>' +
        '<button class="action" type="submit">Save resolution</button></form></div>'
  ).join('');
  el('review-list').querySelectorAll('[data-review-id]').forEach(form => {
    form.onsubmit = event => { event.preventDefault(); resolveReview(Number(form.dataset.reviewId)); };
  });
}
function reviewText(value) {
  return String(value == null ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
async function resolveReview(id) {
  const node = el('review-' + id);
  if (!node) return;
  const button = node.querySelector('button');
  const error = el('review-error-' + id);
  error.textContent = '';
  button.disabled = true;
  try {
    const result = await getJson('/api/review/' + id + '/resolve', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: el('review-reason-' + id).value, evidenceRef: el('review-source-' + id).value }) });
    if (!result.resolved && !result.alreadyResolved) throw new Error('The review item was not resolved.');
    node.remove();
    toast('Resolution saved');
    loadOverview();
    if (!document.querySelector('.review-item')) loadReview();
  } catch (e) { error.textContent = e.message || 'Could not save the resolution.'; }
  finally { button.disabled = false; }
}

const recentQuestions = [];

function chatBubble(kind, message) {
  const bubble = document.createElement('div');
  bubble.className = 'bubble ' + kind;
  bubble.textContent = message;
  el('chat-log').appendChild(bubble);
  return bubble;
}

function reviewDraft(draft) {
  const input = el('manual-update-text');
  if (el('apply-update').disabled) {
    toast('Wait for the current update to finish.');
    return;
  }
  if (input.value.trim() && input.value !== draft && !window.confirm('Replace your unsaved Overview text with this draft?')) return;
  switchTab('home');
  input.value = draft;
  setManualStatus('Review this draft before applying. Apply processes all saved updates, renews eligible subscriptions and prepares tomorrow’s sheet.');
  input.focus();
  input.scrollIntoView({ block: 'center' });
}

el('new-chat').onclick = () => {
  recentQuestions.length = 0;
  el('chat-log').replaceChildren(el('chat-intro'));
  el('new-chat').classList.add('hidden');
  el('chat-input').value = '';
  el('chat-input').focus();
};

el('chat-input').onkeydown = event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    el('chat-form').requestSubmit();
  }
};

el('chat-form').onsubmit = async event => {
  event.preventDefault();
  const input = el('chat-input');
  const question = input.value;
  if (!question.trim() || el('chat-send').disabled) return;
  input.value = '';
  const buttons = document.querySelectorAll('.prompt-chips button, #chat-send');
  buttons.forEach(button => { button.disabled = true; });
  el('new-chat').classList.remove('hidden');
  chatBubble('you', question);
  const reply = chatBubble('bot thinking', 'Thinking…');
  window.scrollTo(0, document.body.scrollHeight);
  try {
    const data = await getJson('/api/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question, history: recentQuestions })
    });
    reply.textContent = data.answer;
    const evidence = document.createElement('div');
    evidence.className = 'mode-chip';
    const labels = [data.mode, ...(data.sources || [])];
    evidence.textContent = labels.filter(Boolean).join(' · ');
    reply.appendChild(evidence);
    if (data.draft && !el('manual-updates-panel').classList.contains('hidden')) {
      const review = document.createElement('button');
      review.type = 'button';
      review.className = 'action secondary';
      review.textContent = 'Review on Overview';
      review.onclick = () => reviewDraft(data.draft);
      reply.appendChild(review);
    }
    if (data.draft || data.mode === 'preview' || question.length > ${MAX_HISTORY_CHARS}) {
      recentQuestions.length = 0;
    } else {
      recentQuestions.push(question);
      if (recentQuestions.length > ${MAX_HISTORY_QUESTIONS}) recentQuestions.shift();
    }
  } catch (e) {
    reply.textContent = e.message || 'Could not answer this question.';
  } finally {
    reply.classList.remove('thinking');
    buttons.forEach(button => { button.disabled = false; });
  }
  if (!el('tab-chat').classList.contains('hidden')) window.scrollTo(0, document.body.scrollHeight);
};

loadOverview();
setInterval(loadOverview, 30000);
</script>
</body>
</html>`;

export const LINK_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#0f1714">
<title>Link WhatsApp — Bring My Flowers</title>
<style>
  :root { --brand:#0f1714; --accent:#c45c6a; --muted:#7a8f86; --serif:"Instrument Serif", Georgia, serif; --sans:"DM Sans", system-ui, sans-serif; }
  body {
    margin: 0; min-height: 100vh; font-family: var(--sans); color: var(--brand);
    display: flex; align-items: center; justify-content: center; padding: 24px;
    background: radial-gradient(ellipse at 20% 0%, rgba(196,92,106,0.1), transparent 50%), #f4f7f5;
  }
  .box {
    background: #fff; border: 1px solid rgba(15,23,20,0.08); border-radius: 22px;
    padding: 36px 32px; max-width: 420px; text-align: center; box-shadow: 0 32px 80px rgba(15,23,20,0.1);
  }
  h1 { font-family: var(--serif); font-size: 2rem; font-weight: 400; margin: 0 0 8px; }
  p { color: var(--muted); margin: 0 0 8px; font-size: 14px; }
  #qr { margin: 20px auto; min-height: 260px; display: grid; place-items: center; }
  #qr img { width: 240px; height: 240px; border-radius: 12px; background: #f4f7f5; padding: 8px; }
  .status { font-weight: 600; margin-top: 12px; font-size: 14px; }
  a.btn {
    display: inline-block; margin-top: 20px; background: var(--brand); color: #f4faf7;
    text-decoration: none; padding: 12px 20px; border-radius: 12px; font-weight: 600; font-size: 14px;
  }
</style>
</head>
<body>
  <div class="box">
    <h1>Link WhatsApp</h1>
    <p>WhatsApp → Linked Devices → Link a Device → scan below.</p>
    <div id="qr"><p>Waiting for QR…</p></div>
    <div class="status" id="status">Starting…</div>
    <a class="btn" href="/">Open owner console</a>
  </div>
<script>
const el = id => document.getElementById(id);

async function refresh() {
  try {
    const health = await fetch('/api/health').then(r => r.json());
    const status = el('status');
    if (health.whatsappConnected && health.linked) {
      const phone = health.phoneNumber ? String(health.phoneNumber) : '';
      status.textContent = phone ? 'Connected · ' + phone : 'Connected';
      el('qr').innerHTML = phone
        ? '<p>Linked as <strong>' + phone.replace(/</g, '&lt;') + '</strong></p>'
        : '<p>WhatsApp is linked.</p>';
      return;
    }
    status.textContent = health.linked ? 'Reconnecting…' : 'Scan the QR';
    const qrRes = await fetch('/api/qr');
    el('qr').innerHTML = qrRes.ok
      ? '<img alt="QR" src="' + (await qrRes.json()).qr + '">'
      : '<p>No QR yet — wait a few seconds.</p>';
  } catch {
    el('status').textContent = 'Bot not reachable';
  }
}
refresh();
setInterval(refresh, 3000);
</script>
</body>
</html>`;

export const LOGIN_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#0f1714">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/icon.svg">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="BMF">
<title>Sign in — Bring My Flowers</title>
<style>
  :root { --brand:#0f1714; --accent:#c45c6a; --muted:#7a8f86; --serif:"Instrument Serif", Georgia, serif; --sans:"DM Sans", system-ui, sans-serif; }
  body {
    margin: 0; min-height: 100vh; font-family: var(--sans); color: var(--brand);
    display: flex; align-items: center; justify-content: center; padding: 24px;
    background: radial-gradient(ellipse at 20% 0%, rgba(196,92,106,0.1), transparent 50%), #f4f7f5;
  }
  .box {
    background: #fff; border: 1px solid rgba(15,23,20,0.08); border-radius: 22px;
    padding: 36px 32px; max-width: 360px; width: 100%; text-align: center; box-shadow: 0 32px 80px rgba(15,23,20,0.1);
  }
  h1 { font-family: var(--serif); font-size: 2rem; font-weight: 400; margin: 0 0 8px; }
  p { color: var(--muted); margin: 0 0 20px; font-size: 14px; }
  input {
    width: 100%; font: 16px/1.4 var(--sans); color: var(--brand); background: #f4f7f5;
    border: 1px solid rgba(15,23,20,0.12); border-radius: 12px; padding: 14px 16px; box-sizing: border-box;
  }
  button {
    width: 100%; margin-top: 12px; background: var(--brand); color: #f4faf7; border: none;
    padding: 14px 20px; border-radius: 12px; font-weight: 600; font-size: 15px; cursor: pointer;
  }
  .error { color: var(--accent); font-size: 13px; min-height: 18px; margin-top: 12px; }
</style>
</head>
<body>
  <div class="box">
    <h1>Bring My Flowers</h1>
    <p>Enter the console password to continue.</p>
    <form id="login-form">
      <input type="password" id="password" placeholder="Password" autofocus autocomplete="current-password">
      <button type="submit">Sign in</button>
      <div class="error" id="error"></div>
    </form>
  </div>
<script>
document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const password = document.getElementById('password').value;
  const errorEl = document.getElementById('error');
  errorEl.textContent = '';
  try {
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password })
    });
    if (res.ok) {
      location.href = '/';
    } else {
      errorEl.textContent = 'Wrong password.';
    }
  } catch {
    errorEl.textContent = 'Could not reach the bot.';
  }
});
</script>
</body>
</html>`;
