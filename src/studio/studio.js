(() => {
  'use strict';
  const vault=window.openLocalVault('Owner Studio');
  const $ = id => document.getElementById(id);
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  const button = (action, title, style = '') => `<button type="button" data-action="${action}" class="${style}">${escape(title)}</button>`;
  const option = (value, label, selected) => `<option value="${escape(value)}" ${selected === value ? 'selected' : ''}>${escape(label)}</option>`;
  const labels = { id: 'Unique job ID', customer: 'Customer', item: 'Service or item', stage: 'Work stage', due: 'Job due date', balance: 'Remaining balance' };
  let state, draft, file, demo, working = false, visible = [], limit = 25;
  const path = () => '/api/spaces/' + state.id;
  const inputQuery = () => demo ? '?demo=1' : file ? '?name=' + encodeURIComponent(file.name) : '';
  const json = body => ({ method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
  async function request(url, options = {}) {
    const response = await fetch(url, { ...options, headers: {
      'x-bmf-session': await vault.unlock(), 'x-studio': 'local', 'x-version': String(state?.version ?? 0), ...options.headers
    } });
    if (response.status===401) vault.expired();
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Check your file and try again.');
    return result;
  }
  async function run(task) {
    if (working) return;
    working = true;
    $('desk').inert = $('businesses').inert = true;
    $('error').textContent = '';
    $('busy').textContent = 'Working locally…';
    try { await task(); }
    catch (err) {
      $('error').textContent = err instanceof TypeError ? 'Cannot reach the local studio. Restart the server and refresh.' : err.message;
      $('error').scrollIntoView({ block: 'nearest' });
    } finally {
      working = false;
      $('desk').inert = $('businesses').inert = false;
      $('busy').textContent = '';
    }
  }
  function welcome() {
    $('desk').innerHTML = `<section class="intro"><div class="eyebrow">Owner studio</div>
      <h1>Know what needs your attention today.</h1>
      <p>Turn your order book into a daily plan. Check what’s late, who owes a balance and which details are missing. Your files stay on this computer.</p>
      <form id="create" class="actions"><input aria-label="Business name" name="name" required maxlength="80" placeholder="Your business name">
      <button class="primary">Create workspace</button>${state ? button('cancel', 'Cancel') : ''}</form>
      <small>Anyone who unlocks this vault can open its workspaces. Use separate vaults for different owners. A sample is available after setup.</small></section>`;
  }
  async function load(id) {
    const spaces = await request('/api/spaces');
    const selected = spaces.find(s => s.id === id) || spaces[0];
    const data = selected && await request('/api/spaces/' + selected.id);
    state = data;
    $('businesses').innerHTML = selected ? `<select aria-label="Choose a business" id="switch">${spaces.map(s => option(s.id, s.name, selected.id)).join('')}</select>${button('new','+ Business')}` : '';
    if (!state) return welcome();
    draw();
  }
  function furniture() {
    return `<footer class="line"><small>Encrypted local vault · Lock after use · No messages or payments sent</small><div class="actions">
      ${state.file ? button('export','Export JSON') : ''}
      ${state.undo ? button('undo','Restore previous version') : ''}${button('delete', 'Delete workspace','flat danger')}</div></footer>`;
  }
  function draw() {
    file = draft = null;
    demo = false;
    const { name, report, file: source } = state;
    if (!report) {
      $('desk').innerHTML = `<section class="intro"><div class="eyebrow">${escape(name)} · First import</div><h1>Bring in your order book.</h1>
        <p>Choose a UTF-8 CSV with one row per job. Start with what you have. You’ll review how each column is used before anything is saved.</p>
        <div class="actions">${button('import','Choose CSV','primary')}${button('demo','Try sample orders')}</div>
        <small>Up to 2 MB and 5,000 rows. Useful fields include job ID, customer, service, stage, due date and remaining balance.</small></section>${furniture()}`;
      return;
    }
    const s = report.summary;
    const gap = report.records.find(r => !r.blocked && r.issues.includes('Check due date'));
    const cards = [['open','Active jobs',s.open],['overdue','Past due',s.late],['balances','Outstanding',money(s.outstanding)],['review','Needs review',s.reviews]];
    $('desk').innerHTML = `<div class="line"><div><div class="eyebrow">Owner studio &nbsp; / &nbsp; ${report.today}</div><h1>${escape(name)}</h1>
      <p class="source">${escape(source.name)} · ${source.count} records · Version ${state.version}</p></div>
      <div class="actions">${button('rules','Review setup')}${button('import','Replace CSV','primary')}</div></div>
      <div class="metrics">${cards.map(([key,title,value]) => `<button class="metric ${key === 'overdue' && value ? 'warn' : ''}" data-action="query" data-query="${key}"><small>${title}</small><b>${value ?? '—'}</b></button>`).join('')}</div>
      <div class="grid"><div class="panel assist"><div class="eyebrow">Local assistant · Read only</div><h2>Ask your order book</h2>
      <div class="chips">${['What’s next?', 'Who owes money?', 'Show workflow', 'What’s missing?'].map(q => `<button data-action="query" data-query="${q}">${q}</button>`).join('')}</div>
      <form class="actions" id="ask"><input id="question" name="question" aria-label="Ask your records" placeholder="Try a customer name or job ID" maxlength="300" required><button class="primary">Ask</button></form><div id="answer" role="status"></div></div>
      <div class="panel"><div class="eyebrow">Data check</div><h2>${report.gaps.length ? 'What I still need' : 'Ready for review'}</h2>
      ${report.gaps.length ? '<ul>' + report.gaps.map(q => '<li>' + escape(q) + '</li>').join('') + '</ul>' : '<p>No missing fields detected. Review your rules when your process changes.</p>'}
      ${gap ? `<form id="supply" class="space"><label for="deadline">Due date for ${escape(gap.id || 'record #' + gap.row)}</label>
        <div class="actions"><input id="deadline" type="date" name="day" required><input type="hidden" name="row" value="${gap.row}"><button>Save date</button></div>
        <small>Saved here only. Update the original before importing a changed file.</small></form>` : ''}
      <div class="chips">${report.stages.map(s => `<span class="pill" title="${s.closed ? 'Closed' : 'Active'}">${escape(s.stage)} · ${s.count}</span>`).join('')}</div></div></div>
      <section><div class="line"><h2 id="title">All records</h2>${button('all', 'Show all')}</div>
      <div id="records"></div><small class="source">Source records include the header as record 1. Dates use this computer’s local day. Totals exclude ambiguous IDs and invalid balances.</small></section>${furniture()}`;
    table(report.records);
  }
  function money(value) {
    return value === null ? '—' : new Intl.NumberFormat('en-US', { style: 'currency', currency: state.report.summary.currency }).format(value / 100);
  }
  function table(rows, title = 'All records', count = 25) {
    visible = rows;
    limit = count;
    $('title').textContent = title + ' · ' + rows.length;
    $('records').innerHTML = !rows.length ? '<p>No matching records.</p>' : `<div class="scroll"><table><thead><tr><th>Record</th><th>Customer / ID</th><th>Work</th><th>Stage</th><th>Due date</th><th>Balance</th></tr></thead><tbody>${rows.slice(0, limit).map(r => `<tr><td>#${r.row}</td>
      <td>${escape(r.customer || '—')}<small>${escape(r.id)}</small></td><td>${escape(r.item || '—')}<small>${escape(r.step)}</small><small class="warn">${escape(r.issues.join(' · '))}</small></td>
      <td><span class="pill ${r.late ? 'late' : ''}">${escape(r.stage || '—')}</span></td><td class="${r.late ? 'warn' : ''}">${r.day || '—'}${r.supplied ? '<small>Owner supplied</small>' : ''}</td><td>${money(r.balance)}</td></tr>`).join('')}</tbody></table></div>${rows.length > limit ? button('more','Show more') : ''}`;
  }
  async function ask(question) {
    const response = await request(path() + '/ask', json({ question }));
    const records = new Map(state.report.records.map(r => [r.row,r]));
    $('answer').innerHTML = `<div class="result"><p>${escape(response.message)}</p><small>${escape(response.source)} · ${response.count} matches</small></div>`;
    $('question').value = question;
    table(response.rows.map(row => records.get(row)), response.scope);
  }
  function setup() {
    const { rules, name, headers, sample, count } = draft;
    $('desk').innerHTML = `<div class="eyebrow">${escape(state.name)} · Owner review</div><h1>How does your business work?</h1>
      <p class="source">${escape(name)} · ${count} records. Check the first rows and correct any guesses.</p><section>
      <div class="scroll"><table><thead><tr>${headers.map(h => '<th>' + escape(h) + '</th>').join('')}</tr></thead><tbody>${sample.map(row => '<tr>' + row.cells.map(c => '<td>' + escape(c) + '</td>').join('') + '</tr>').join('')}</tbody></table></div>
      <h2>Match your columns</h2><p>Choose “Not provided” when unsure. Use YYYY-MM-DD for dates and positive numbers or zero for balances. Keep one currency per file.</p>
      <div class="map">${Object.entries(labels).map(([key,label]) => `<label>${label}<select id="m-${key}">${option('','Not provided',rules.map[key])}${headers.map(h => option(h,h,rules.map[key])).join('')}</select></label>`).join('')}</div>
      <div class="space" id="stages"></div>
      <label class="space" id="currencyField">Currency &nbsp; <select id="currency">${option('','Choose currency',rules.currency)}${['USD','INR','GBP','EUR','CAD','AUD'].map(c => option(c,c,rules.currency)).join('')}</select></label>
      <p class="space">${file || demo ? state.file ? 'Saving replaces the current records. You can restore one previous version.' : 'Save this file and your rules on this device.' : 'Changes apply to the current file. One previous version is kept.'}</p>
      <div class="actions space">${button('save',state.file && (file || demo) ? 'Confirm replacement' : 'Confirm and save','primary')}${button('cancel','Cancel')}</div></section>`;
    updateStages();
    $('currencyField').hidden = !$('m-balance').value;
  }
  function updateStages() {
    const stage = $('m-stage').value;
    const values = draft.choices[draft.headers.indexOf(stage)];
    $('stages').innerHTML = !stage ? '<p>No stages mapped. Active and late counts will be unavailable.</p>' : !values ? '<p>Choose a column with up to 60 short stage labels.</p>' :
      `<h3>Which stages finish a job?</h3><p>Unchecked stages count as active. Finished jobs may still have an unpaid balance.</p><div class="chips">${values.map((s,i) => `<label class="check"><input type="checkbox" value="${i}" ${draft.rules.map.stage === stage && draft.rules.closed.includes(s) ? 'checked' : ''}> ${escape(s)}</label>`).join('')}</div>
      <details><summary>Teach the assistant your next steps</summary><p>Optional. Tell staff what to do at each stage. You can change these instructions later.</p>
      <div class="map">${values.map((s,i) => `<label>${escape(s)}<input type="text" style="width:100%" class="step" data-index="${i}" maxlength="180"
        placeholder="Next step" value="${escape(draft.rules.map.stage === stage ? draft.rules.steps?.find(t => t.stage === s)?.action : '')}"></label>`).join('')}</div></details>`;
  }
  async function preview(source) {
    const example = !source;
    if (source?.size > 2097152) throw new Error('Choose a CSV under 2 MB.');
    draft = await request(path() + '/preview' + (example ? '?demo=1' : '?name=' + encodeURIComponent(source.name)), {
      method: 'POST', body: source, headers: { 'Content-Type': 'text/csv' }
    });
    file = source;
    demo = example;
    setup();
  }
  async function save() {
    const map = Object.fromEntries(Object.keys(labels).map(key => [key, $('m-' + key).value]));
    const values = draft.choices[draft.headers.indexOf(map.stage)];
    const closed = [...document.querySelectorAll('#stages input:checked')].map(el => values[el.value]);
    const steps = [...document.querySelectorAll('.step')].filter(el => el.value.trim())
      .map(el => ({ stage: values[el.dataset.index], action: el.value.trim() }));
    const rules = { map, closed, steps, currency: $('currency').value };
    const payload = json({ rules, file: file ? await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1]);
      reader.onerror = () => reject(new Error('Choose the file again.'));
      reader.readAsDataURL(file);
    }) : undefined });
    payload.headers['x-digest'] = draft.digest;
    state = await request(path() + '/save' + inputQuery(), payload);
    draw();
    window.scrollTo(0, 0);
  }
  document.addEventListener('change', e => {
    if (e.target.id === 'switch') run(() => load(e.target.value));
    if (e.target.id === 'm-stage') updateStages();
    if (e.target.id === 'm-balance') $('currencyField').hidden = !e.target.value;
    if (e.target.id === 'file' && e.target.files[0]) run(() => preview(e.target.files[0]));
  });
  document.addEventListener('submit', e => {
    e.preventDefault();
    const data = new FormData(e.target);
    if (e.target.id === 'supply') run(async () => {
      state = await request(path() + '/deadline', json({ row: Number(data.get('row')), day: data.get('day') }));
      draw();
    });
    if (e.target.id === 'create') run(async () => load((await request('/api/spaces', json({ name: data.get('name') }))).id));
    if (e.target.id === 'ask') run(() => ask(data.get('question')));
  });
  document.addEventListener('click', e => {
    const action = e.target.closest('button[data-action]')?.dataset;
    if (!action || working) return;
    if (action.action === 'import') { $('file').value = ''; return $('file').click(); }
    run(async () => {
      switch (action.action) {
        case 'new': return welcome();
        case 'demo': return preview(null);
        case 'cancel': return draw();
        case 'export': {
          if (!confirm('Save an unencrypted copy of the records? Choose a private folder outside cloud sync.')) return;
          const value=await request(path()+'/export');
          const a=document.createElement('a');
          a.href=URL.createObjectURL(new Blob([JSON.stringify(value)],{type:'application/json'}));
          a.download='business-records.json';
          a.click();
          setTimeout(()=>URL.revokeObjectURL(a.href),1000);
          return;
        }
        case 'rules': draft = state.file; file = null; demo = false; return setup();
        case 'save': return save();
        case 'query': return ask(action.query);
        case 'more': return table(visible, $('title').textContent.split(' · ')[0], limit + 50);
        case 'all': return draw();
        case 'undo':
          if (confirm('Restore the previous file and rules? Current changes will be lost.')) {
            state = await request(path() + '/undo', json({}));
            draw();
          }
          return;
        case 'delete': {
          const name = prompt('Type ' + state.name + ' to permanently delete both versions of this business.');
          if (name === null) return;
          await request(path(), { ...json({ name }), method: 'DELETE' });
          return load();
        }
      }
    });
  });
  run(() => load());
})();
