'use strict';
/* Minhas Finanças — app independente (GitHub Pages + Supabase, ou modo local no navegador) */
(function () {
  const CFG = window.FIN_CONFIG || {};
  const LOCAL = !(CFG.supabaseUrl && CFG.supabaseKey);
  let sb = null;
  const S = { config: null, lancs: new Map(), movs: new Map(), user: null, tab: lerLS('fin-tab') || 'painel', ui: {} };
  const app = document.getElementById('app');

  /* ---------- utilidades ---------- */
  function lerLS(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function gravLS(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* sem armazenamento */ } }
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const r2 = v => Math.round((+v || 0) * 100) / 100;
  const fmt = v => { v = r2(v); return (v < 0 ? '-' : '') + 'R$ ' + Math.abs(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
  const fmt0 = v => { v = Math.round(+v || 0); return (v < 0 ? '-' : '') + 'R$ ' + Math.abs(v).toLocaleString('pt-BR'); };
  const MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  const SEM = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
  const pad = n => String(n).padStart(2, '0');
  const ym = (y, m) => y + '-' + pad(m);
  function addM(s, n) { let [y, m] = s.split('-').map(Number); m += n; y += Math.floor((m - 1) / 12); m = ((m - 1) % 12 + 12) % 12 + 1; return ym(y, m); }
  const mesNome = s => s ? MES[+s.slice(5, 7) - 1] + '/' + s.slice(2, 4) : '—';
  function hojeISO() { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function diasNoMes(s) { const [y, m] = s.split('-').map(Number); return new Date(y, m, 0).getDate(); }
  const dataNoMes = (s, dia) => s + '-' + pad(Math.min(Math.max(1, +dia || 1), diasNoMes(s)));
  function addD(iso, n) { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  const dBR = iso => iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) : '';
  const dBRano = iso => iso ? dBR(iso) + '/' + iso.slice(2, 4) : '';
  const diaSem = iso => new Date(iso + 'T12:00:00').getDay();
  function parseValor(s) {
    if (typeof s === 'number') return s;
    s = String(s || '').replace(/[R$\s]/g, '');
    if (!s) return NaN;
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
    return parseFloat(s);
  }
  const novoId = p => p + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const clone = o => JSON.parse(JSON.stringify(o));
  function toast(msg, ms) {
    const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t);
    setTimeout(() => t.remove(), ms || 2600);
  }

  /* ---------- armazenamento ---------- */
  const DB = {
    async loadAll() {
      if (LOCAL) { const o = JSON.parse(lerLS('fin-local') || '{}'); return Object.keys(o).map(id => ({ id, tipo: o[id].tipo, dados: o[id].dados })); }
      let out = [], from = 0;
      for (;;) {
        const { data, error } = await sb.from('registros').select('id,tipo,dados').range(from, from + 999);
        if (error) throw error;
        out = out.concat(data); if (data.length < 1000) break; from += 1000;
      }
      return out;
    },
    async put(rows) {
      if (LOCAL) { const o = JSON.parse(lerLS('fin-local') || '{}'); rows.forEach(r => { o[r.id] = { tipo: r.tipo, dados: r.dados }; }); gravLS('fin-local', JSON.stringify(o)); return; }
      const agora = new Date().toISOString();
      for (let i = 0; i < rows.length; i += 400) {
        const chunk = rows.slice(i, i + 400).map(r => ({ user_id: S.user.id, id: r.id, tipo: r.tipo, dados: r.dados, atualizado_em: agora }));
        const { error } = await sb.from('registros').upsert(chunk, { onConflict: 'user_id,id' });
        if (error) throw error;
      }
    },
    async del(ids) {
      if (LOCAL) { const o = JSON.parse(lerLS('fin-local') || '{}'); ids.forEach(id => delete o[id]); gravLS('fin-local', JSON.stringify(o)); return; }
      for (let i = 0; i < ids.length; i += 200) {
        const { error } = await sb.from('registros').delete().in('id', ids.slice(i, i + 200));
        if (error) throw error;
      }
    }
  };
  function aplicar(rows) {
    S.config = null; S.lancs.clear(); S.movs.clear();
    for (const r of rows) {
      if (r.tipo === 'config') S.config = clone(r.dados);
      else if (r.tipo === 'lanc') S.lancs.set(r.id, Object.assign(clone(r.dados), { id: r.id }));
      else if (r.tipo === 'mov') S.movs.set(r.id, Object.assign(clone(r.dados), { id: r.id }));
    }
    if (S.config) normalizaConfig(S.config);
  }
  function semId(o) { const c = Object.assign({}, o); delete c.id; return c; }
  async function guardar(fn, okMsg) {
    try { await fn(); if (okMsg) toast(okMsg); render(); return true; }
    catch (e) { console.error(e); toast('Não salvou: ' + (e.message || 'verifique a internet e tente de novo.'), 5000); return false; }
  }
  const salvarConfig = () => DB.put([{ id: 'config', tipo: 'config', dados: S.config }]);
  async function salvarLancs(arr) { await DB.put(arr.map(l => ({ id: l.id, tipo: 'lanc', dados: semId(l) }))); arr.forEach(l => S.lancs.set(l.id, l)); }
  async function salvarMov(m) { await DB.put([{ id: m.id, tipo: 'mov', dados: semId(m) }]); S.movs.set(m.id, m); }

  function configPadrao() {
    return {
      saldo: { valor: 0, data: hojeISO() },
      receitas: [], semanais: [], contas: [], cartoes: [], pessoas: [],
      categorias: ['SUPER MERCADO', 'DELIVERY', 'PADARIA', 'RESTAURANTE', 'CARRO GASOLINA', 'CARRO PEÇA', 'FARMACIA', 'ASSINATURA', 'LAZER', 'CASA', 'OUTROS'].map(n => ({ nome: n, grupo: grupoPadrao(n), reembolsavel: false })),
      meta: { gastoMensal: 2000, cartaoDia: '', superavit: 300, horizonte: 12 }
    };
  }
  function grupoPadrao(n) {
    const G = {
      'Comer fora': ['DELIVERY', 'PADARIA', 'RESTAURANTE', 'MERENDA'],
      'Mercado e casa': ['SUPER MERCADO', 'CASA', 'CONTAS', 'TELEFONE', 'PISCINA'],
      'Carro': ['CARRO', 'CARRO GASOLINA', 'CARRO PEÇA', 'ESTACIONAMENTO'],
      'Saúde e cuidado': ['FARMACIA', 'REMEDIO', 'SAUDE', 'CUIDADO PESSOAL', 'ACADEMIA'],
      'Família': ['THOMAS', 'MAMAE', 'LIDUINA', 'ADRIANA', 'DONA MARIA'],
      'Lazer e assinaturas': ['ASSINATURA', 'CINEMA', 'JOGO', 'LAZER', 'VIDEOGAME'],
      'Compras': ['TENIS', 'VENTILADOR'],
      'Dívidas e juros': ['EMPRESTIMO', 'JUROS', 'CARTÃO'],
      'Trabalho (reembolsa)': ['CAIXA DE OBRA']
    };
    for (const g in G) if (G[g].includes(n)) return g;
    return 'Outros';
  }
  function normalizaConfig(c) {
    const p = configPadrao();
    for (const k of ['receitas', 'semanais', 'contas', 'cartoes', 'pessoas', 'categorias']) if (!Array.isArray(c[k])) c[k] = p[k];
    c.saldo = Object.assign(p.saldo, c.saldo || {});
    c.meta = Object.assign(p.meta, c.meta || {});
    if (!c.conferidos) c.conferidos = {};
    if (!Array.isArray(c.investimentos)) c.investimentos = [];
  }

  /* ---------- regras de cartão e projeção ---------- */
  const cartaoPor = nome => S.config.cartoes.find(c => c.nome === nome);
  function faturaCalc(data, cartaoNome) {
    const c = cartaoPor(cartaoNome); if (!c || !data) return null;
    const d = +data.slice(8, 10); const base = data.slice(0, 7);
    const fech = +c.fech || 1, venc = +c.venc || 10;
    const off = venc > fech ? (d <= fech ? 0 : 1) : (d <= fech ? 1 : 2);
    return addM(base, off);
  }
  const faturaDe = l => l.fatura1 || faturaCalc(l.data, l.cartao);
  const reembolsavel = cat => !!(S.config.categorias.find(c => c.nome === cat) || {}).reembolsavel;
  const grupoDe = cat => (S.config.categorias.find(c => c.nome === cat) || {}).grupo || (cat ? grupoPadrao(cat) : 'Sem categoria');

  function calc() {
    const fat = {}, deve = {}, lancEuMes = {};
    for (const l of S.lancs.values()) {
      const f = faturaDe(l); const n = Math.max(1, Math.round(+l.parcelas || 1)); const v = +l.valor || 0; const p = l.pessoa || 'Eu';
      if (p === 'Eu' && l.data && !reembolsavel(l.categoria)) { const pm = l.data.slice(0, 7); lancEuMes[pm] = (lancEuMes[pm] || 0) + v; }
      if (!f) continue;
      for (let i = 0; i < n; i++) {
        const m = addM(f, i);
        const byC = fat[l.cartao] || (fat[l.cartao] = {});
        const fc = byC[m] || (byC[m] = { total: 0, itens: [], pessoas: {} });
        const it = { l, n: i + 1, de: n, valor: v };
        fc.total += v; fc.itens.push(it); fc.pessoas[p] = (fc.pessoas[p] || 0) + v;
        if (p !== 'Eu') {
          const byP = deve[p] || (deve[p] = {});
          const d = byP[m] || (byP[m] = { total: 0, itens: [] });
          d.total += v; d.itens.push(it);
        }
      }
    }
    const C = { fat, deve, lancEuMes, hoje: hojeISO() };
    C.mesHoje = C.hoje.slice(0, 7);
    C.proj = projetar(C);
    return C;
  }

  function projetar(C) {
    const cfg = S.config, ini = cfg.saldo.data || C.hoje, mes0 = ini.slice(0, 7);
    const N = Math.max(3, Math.min(24, +cfg.meta.horizonte || 12));
    const mesFim = addM(mes0, N - 1), fimISO = dataNoMes(mesFim, 31), amanha = addD(ini, 1);
    const ev = [];
    const futuro = (data, valor, desc, tipo) => { valor = r2(valor); if (valor && data > ini && data <= fimISO) ev.push({ data, valor, desc, tipo }); };
    const pend = (data, valor, desc, tipo, ref) => {
      valor = r2(valor); if (!valor) return;
      const atrasado = data <= ini;
      if (atrasado) data = amanha;
      if (data <= fimISO) ev.push({ data, valor, desc, tipo, ref, atrasado, venc: ref && ref.venc });
    };
    for (let m = mes0; m <= mesFim; m = addM(m, 1))
      for (const r of cfg.receitas) futuro(dataNoMes(m, r.dia), +r.valor, r.nome, 'receita');
    if (cfg.semanais.some(w => +w.valor))
      for (let d = amanha; d <= fimISO; d = addD(d, 1)) { const wd = diaSem(d); for (const w of cfg.semanais) if (+w.diaSemana === wd) futuro(d, +w.valor, w.nome, 'receita'); }
    for (const c of cfg.contas) {
      for (let m = c.pagaAte ? addM(c.pagaAte, 1) : mes0; m <= mesFim && (!c.ultima || m <= c.ultima); m = addM(m, 1)) {
        const v = dataNoMes(m, c.dia);
        pend(v, -(+c.valor || 0), c.nome, 'conta', { tipo: 'conta', nome: c.nome, mes: m, venc: v });
      }
    }
    // estimativa de compras do dia a dia ainda não lançadas
    const est = {}; const cd = cfg.meta.cartaoDia, meta = +cfg.meta.gastoMensal || 0;
    if (cd && meta && cartaoPor(cd)) {
      for (let P = mes0; P <= mesFim; P = addM(P, 1)) {
        let r = Math.max(0, meta - (C.lancEuMes[P] || 0));
        if (P === mes0) { const dm = diasNoMes(P); const rest = dm - (+ini.slice(8, 10)); r = Math.min(r, meta * rest / dm); }
        const fm = faturaCalc(dataNoMes(P, 15), cd);
        est[fm] = (est[fm] || 0) + r;
      }
    }
    for (const c of cfg.cartoes) {
      for (let m = c.pagaAte ? addM(c.pagaAte, 1) : mes0; m <= mesFim; m = addM(m, 1)) {
        const lan = ((C.fat[c.nome] || {})[m] || {}).total || 0;
        const e = c.nome === cd ? (est[m] || 0) : 0;
        const v = dataNoMes(m, c.venc);
        if (lan || e) pend(v, -(lan + e), 'Fatura ' + c.nome + ' ' + mesNome(m) + (e ? ' (+' + fmt0(e) + ' estimado)' : ''), 'fatura', { tipo: 'fatura', nome: c.nome, mes: m, venc: v, estimado: e });
      }
    }
    for (const p of cfg.pessoas) {
      const byP = C.deve[p.nome] || {};
      for (let m = p.devolveuAte ? addM(p.devolveuAte, 1) : mes0; m <= mesFim; m = addM(m, 1)) {
        const v = (byP[m] || {}).total || 0; const dv = dataNoMes(m, p.dia || 5);
        if (v) pend(dv, v, p.nome + ' devolve (fatura ' + mesNome(m) + ')', 'devolucao', { tipo: 'devolucao', nome: p.nome, mes: m, venc: dv });
      }
    }
    for (const mv of S.movs.values()) futuro(mv.data, +mv.valor, mv.desc, mv.valor > 0 ? 'extra' : 'saida');
    // investimentos: aportes/resgates registrados depois do saldo e aportes planejados
    for (const iv of cfg.investimentos || []) {
      for (const h of iv.hist || []) if (h.tipo === 'aporte' || h.tipo === 'resgate') futuro(h.data, h.tipo === 'aporte' ? -h.valor : +h.valor, (h.tipo === 'aporte' ? 'Aporte: ' : 'Resgate: ') + iv.nome, 'invest');
      if (+iv.aporteMensal > 0 && !iv.encerrado)
        for (let m = iv.aporteAte ? addM(iv.aporteAte, 1) : mes0; m <= mesFim; m = addM(m, 1)) futuro(dataNoMes(m, iv.diaAporte || 5), -iv.aporteMensal, 'Aporte planejado: ' + iv.nome, 'invest');
    }

    ev.sort((a, b) => a.data < b.data ? -1 : a.data > b.data ? 1 : b.valor - a.valor);
    const saldo0 = +cfg.saldo.valor || 0;
    const meses = []; const idx = {};
    for (let m = mes0; m <= mesFim; m = addM(m, 1)) { const o = { mes: m, ent: 0, sai: 0, ini: 0, fim: 0, min: Infinity, diaMin: null, primNeg: null, eventos: [] }; idx[m] = o; meses.push(o); }
    let s = saldo0, cur = mes0, primNeg = null, minG = saldo0, diaMinG = ini;
    idx[mes0].ini = s; idx[mes0].min = s; idx[mes0].diaMin = ini;
    let i = 0;
    while (i < ev.length) {
      const d = ev[i].data, m = d.slice(0, 7);
      while (cur < m) { idx[cur].fim = s; cur = addM(cur, 1); idx[cur].ini = s; idx[cur].min = s; idx[cur].diaMin = dataNoMes(cur, 1); }
      const o = idx[m];
      for (; i < ev.length && ev[i].data === d; i++) {
        const e = ev[i]; s = r2(s + e.valor); e.saldo = s; o.eventos.push(e);
        if (e.valor > 0) o.ent += e.valor; else o.sai -= e.valor;
      }
      if (s < o.min) { o.min = s; o.diaMin = d; }
      if (s < 0 && !o.primNeg) o.primNeg = d;
      if (s < 0 && !primNeg) primNeg = d;
      if (s < minG) { minG = s; diaMinG = d; }
    }
    while (cur <= mesFim) { idx[cur].fim = s; const nx = addM(cur, 1); if (nx > mesFim) break; cur = nx; idx[cur].ini = s; idx[cur].min = s; idx[cur].diaMin = dataNoMes(cur, 1); }
    meses.forEach(o => { o.res = r2(o.ent - o.sai); if (o.min === Infinity) o.min = o.ini; });
    // buraco de curto prazo (este mês + 3): precisa de dinheiro de uma vez (13º, extras)
    let curto = { v: 0, dia: null };
    meses.slice(0, 4).forEach(o => { if (o.min < curto.v) curto = { v: o.min, dia: o.diaMin }; });
    const primNegCurto = meses.slice(0, 4).map(o => o.primNeg).find(Boolean) || null;
    // ajuste mensal fixo ao longo do período
    const sup = +cfg.meta.superavit || 0;
    const aZero = Math.max(0, -s / N);                       // terminar o período sem saldo negativo
    const aportesProj = -ev.filter(e => e.tipo === 'invest').reduce((a, e) => a + e.valor, 0); // aporte também é guardar
    const aSup = Math.max(0, (saldo0 + sup * N - (s + aportesProj)) / N);    // guardar "sup" por mês além do saldo de hoje
    const resMedio = (s - saldo0) / N;                       // resultado médio por mês hoje
    return { ini, mes0, mesFim, N, eventos: ev, meses, saldo0, saldoFinal: s, primNeg, minG, diaMinG, curto, primNegCurto, aZero, aSup, aportesProj, resMedio, sup, est, atrasados: ev.filter(e => e.atrasado) };
  }

  /* ---------- ícones ---------- */
  const IC = {
    painel: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 6-6"/></svg>',
    faturas: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="2" y="5" width="20" height="14" rx="2.5"/><path d="M2 10h20M6 15h4"/></svg>',
    lancar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    pessoas: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18.5 14.8c1.6.8 2.6 2.6 3 5.2"/></svg>',
    gastos: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 3a9 9 0 1 0 9 9h-9z"/><path d="M15 3.5A9 9 0 0 1 20.5 9H15z"/></svg>',
    config: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/></svg>',
    investir: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21v-8"/><path d="M12 13c0-4 3-6 7-6 0 4-3 6-7 6z"/><path d="M12 15c0-3-2.5-5-6-5 0 3 2.5 5 6 5z"/><path d="M7 21h10"/></svg>'
  };
  const TABS = [['painel', 'Painel'], ['faturas', 'Faturas'], ['lancar', 'Lançar'], ['pessoas', 'Quem deve'], ['gastos', 'Gastos'], ['investir', 'Investir'], ['config', 'Ajustes']];

  /* ---------- render principal ---------- */
  let C = null;
  function render() {
    if (!S.config) return renderInicio();
    C = calc();
    const atual = S.config.saldo;
    const velho = (new Date(C.hoje) - new Date(atual.data)) / 864e5;
    app.innerHTML =
      '<header class="top"><div class="wrap"><div><div class="brand">Minhas Finanças' + (LOCAL ? ' · modo local' : '') + '</div>' +
      '<div class="saldo-top num">' + fmt(atual.valor) + '</div>' +
      '<div class="saldo-sub">na conta em ' + dBRano(atual.data) + (velho > 3 ? ' · desatualizado' : '') + '</div></div>' +
      '<button class="ghost" data-act="saldo">Atualizar saldo</button></div></header>' +
      '<nav class="tabs">' + TABS.map(([k, l]) => '<button data-tab="' + k + '" aria-current="' + (S.tab === k) + '"' + (k === 'lancar' ? ' class="lancar"' : '') + '><span class="ic">' + IC[k] + '</span><span class="lbl">' + l + '</span></button>').join('') + '</nav>' +
      '<main id="main"></main>';
    const main = document.getElementById('main');
    ({ painel: vPainel, faturas: vFaturas, lancar: vLancar, pessoas: vPessoas, gastos: vGastos, investir: vInvestir, config: vConfig }[S.tab] || vPainel)(main);
  }

  /* ---------- PAINEL ---------- */
  function vPainel(main) {
    const P = C.proj, cfg = S.config;
    let h = '';
    const velho = (new Date(C.hoje) - new Date(cfg.saldo.data)) / 864e5;
    if (velho > 3) h += '<div class="verdict warn"><b>O saldo é de ' + dBRano(cfg.saldo.data) + '.</b><span>A previsão parte dele. Abra o app do banco, toque em <b>Atualizar saldo</b> e marque as contas que já pagou.</span></div>';

    // veredito
    if (P.primNeg) {
      const mPior = P.meses.reduce((a, b) => b.min < a.min ? b : a);
      h += '<div class="verdict bad"><div class="big">Falta dinheiro a partir de ' + dBRano(P.primNeg) + '</div><ul>' +
        '<li>Pior momento nos próximos ' + P.N + ' meses: <b class="num">' + fmt(P.minG) + '</b> em ' + dBRano(P.diaMinG) + '.</li>' +
        '<li>Saldo no fim de ' + mesNome(P.mesFim) + ': <b class="num">' + fmt(P.saldoFinal) + '</b>.</li>' +
        (mPior.mes !== P.diaMinG.slice(0, 7) ? '' : '') + '</ul></div>';
    } else {
      h += '<div class="verdict good"><div class="big">O dinheiro dá nos próximos ' + P.N + ' meses</div><ul>' +
        '<li>Menor saldo: <b class="num">' + fmt(P.minG) + '</b> em ' + dBRano(P.diaMinG) + '.</li>' +
        '<li>Saldo no fim de ' + mesNome(P.mesFim) + ': <b class="num">' + fmt(P.saldoFinal) + '</b>.</li></ul></div>';
    }

    // quanto ajustar
    const sup = +cfg.meta.superavit || 0, meta = +cfg.meta.gastoMensal || 0;
    const limite = meta - P.aSup;
    const mCurto = addM(P.mes0, 3);
    const extrasFimAno = [...S.movs.values()].filter(m => m.valor > 0 && m.data > cfg.saldo.data && m.data <= addM(C.mesHoje, 2) + '-31').reduce((a, m) => a + m.valor, 0);
    h += '<section class="card"><div class="card-head"><h2>O que fazer</h2><span class="muted small">economia ou renda extra</span></div>' +
      '<div class="kpis">' +
      kpi('Resultado médio por mês', fmt0(P.resMedio), 'entradas menos saídas previstas', P.resMedio < 0 ? 'neg' : 'pos') +
      kpi('Buraco até ' + mesNome(mCurto), P.curto.v < 0 ? fmt0(-P.curto.v) : 'nenhum', P.curto.v < 0 ? 'precisa entrar até ' + dBRano(P.primNegCurto) + ' (13º, extras)' : 'o caixa aguenta', P.curto.v < 0 ? 'neg' : 'pos') +
      kpi('Para fechar ' + mesNome(P.mesFim) + ' no zero', P.aZero > 0.5 ? '+' + fmt0(P.aZero) + '/mês' : 'já fecha', P.aZero > 0.5 ? 'a mais em todo mês' : 'sem ajuste', P.aZero > 0.5 ? 'neg' : 'pos') +
      kpi('Para guardar ' + fmt0(sup) + '/mês', P.aSup > 0.5 ? '+' + fmt0(P.aSup) + '/mês' : 'já guarda', P.aSup > 0.5 ? 'a mais em todo mês' : 'meta atingida', P.aSup > 0.5 ? 'neg' : 'pos') +
      kpi('Gasto do dia a dia possível', limite > 0 ? fmt0(limite) + '/mês' : 'R$ 0', 'para bater a meta de superávit (hoje ' + fmt0(meta) + ')', limite < meta ? 'neg' : 'pos') +
      '</div>' +
      '<div class="hint">A previsão já inclui <b>' + fmt0(meta) + '/mês</b> de compras do dia a dia' + (cfg.meta.cartaoDia ? ' no ' + esc(cfg.meta.cartaoDia) : '') + ' (o que você lança no mês é descontado). ' +
      (extrasFimAno > 0 ? 'Entradas extras previstas até ' + mesNome(addM(C.mesHoje, 2)) + ': <b class="num">' + fmt(extrasFimAno) + '</b>. ' : 'Nenhuma entrada extra prevista para o fim de ano: lance o 13º, horas extras e Uber previstos em <b>Lançar → Entrada</b> com a data em que devem cair. ') +
      'Meta de superávit e de gasto em <b>Ajustes</b>.</div></section>';

    // pendências atrasadas
    const atr = P.atrasados;
    if (atr.length) {
      h += '<section class="card"><div class="card-head"><h2>Venceu antes do saldo informado</h2><span class="pill warn">' + atr.length + '</span></div>' +
        '<p class="small muted" style="margin:0">Se já pagou ou já recebeu, marque. Senão, a previsão conta como se fosse acontecer amanhã.</p><div class="list">' +
        atr.map((e, i) => '<div class="item" style="cursor:default"><div class="t">' + esc(e.desc) + '</div><div class="m">venceu ' + dBRano(e.venc) + '</div>' +
          '<div class="v"><span class="' + (e.valor < 0 ? 'neg' : 'pos') + '">' + fmt(e.valor) + '</span><br><button class="btn sm" data-act="quitar" data-i="' + i + '">' + (e.valor < 0 ? 'Já paguei' : 'Já recebi') + '</button></div></div>').join('') +
        '</div></section>';
    }

    // conferir
    const conf = [...S.lancs.values()].filter(l => l.conferir);
    if (conf.length) {
      h += '<section class="card"><details><summary>Lançamentos para conferir <span class="pill warn">' + conf.length + '</span></summary><div class="list" style="margin-top:8px">' +
        conf.map(l => itemLanc(l, '<div class="small" style="grid-column:1/3;color:var(--warn)">' + esc(l.conferir) + '</div>')).join('') + '</div></details></section>';
    }

    // mês a mês
    h += '<section class="card"><div class="card-head"><h2>Mês a mês</h2><span class="muted small">toque num mês para ver o que entra e sai</span></div>' +
      '<div class="chart">' + grafico(P) + '</div><div class="tbl-wrap"><table><thead><tr><th>Mês</th><th class="r">Entra</th><th class="r">Sai</th><th class="r">Resultado</th><th class="r">Saldo fim</th><th class="r">Menor saldo</th></tr></thead><tbody>' +
      P.meses.map(o => '<tr class="click" data-act="mes" data-m="' + o.mes + '"><td><b>' + mesNome(o.mes) + '</b>' + (o.primNeg ? ' <span class="pill bad">vermelho ' + dBR(o.primNeg) + '</span>' : '') + '</td><td class="r num">' + fmt0(o.ent) + '</td><td class="r num">' + fmt0(o.sai) + '</td><td class="r num ' + (o.res < 0 ? 'neg' : 'pos') + '">' + fmt0(o.res) + '</td><td class="r num ' + (o.fim < 0 ? 'neg' : '') + '">' + fmt0(o.fim) + '</td><td class="r num ' + (o.min < 0 ? 'neg' : '') + '">' + fmt0(o.min) + '</td></tr>').join('') +
      '</tbody></table></div></section>';

    // próximos dias
    const lim = addD(C.hoje, 15);
    const prox = P.eventos.filter(e => e.data >= C.hoje && e.data <= lim);
    h += '<div class="grid2"><section class="card"><h2>Próximos 15 dias</h2>' + (prox.length ? '<div class="list">' + prox.map(e => '<div class="item" style="cursor:default"><div class="t">' + esc(e.desc) + '</div><div class="m">' + dBR(e.data) + ' · ' + SEM[diaSem(e.data)] + ' · saldo ' + fmt0(e.saldo) + '</div><div class="v ' + (e.valor < 0 ? 'neg' : 'pos') + '">' + fmt(e.valor) + '</div></div>').join('') + '</div>' : '<p class="empty">Nada previsto.</p>') + '</section>';

    // a receber
    const rec = cfg.pessoas.map(p => ({ p, ...devePessoa(p) })).filter(x => x.agora > 0 || x.futuro > 0);
    h += '<section class="card"><h2>A receber de terceiros</h2>' + (rec.length ? '<div class="list">' + rec.map(x => '<div class="item" data-tab="pessoas"><div class="t">' + esc(x.p.nome) + '</div><div class="m">' + (x.agora > 0 ? '<span class="pill warn">deve agora ' + fmt(x.agora) + '</span>' : '') + ' próximos meses ' + fmt0(x.futuro) + '</div><div class="v">' + fmt(x.agora + x.futuro) + '</div></div>').join('') + '</div>' : '<p class="empty">Ninguém deve nada.</p>') + '</section></div>';
    main.innerHTML = h;
  }
  function kpi(l, v, s, cls) { return '<div class="kpi"><span class="l">' + esc(l) + '</span><span class="v ' + (cls || '') + '">' + v + '</span><span class="s">' + esc(s || '') + '</span></div>'; }

  function grafico(P) {
    const W = 640, H = 210, L = 52, R = 10, T = 12, B = 26;
    const vals = P.meses.flatMap(o => [o.fim, o.min]).concat([0, P.saldo0]);
    let mx = Math.max(...vals), mn = Math.min(...vals); if (mx === mn) mx += 1;
    const span = mx - mn; mx += span * 0.06; mn -= span * 0.06;
    const n = P.meses.length, x = i => L + (W - L - R) * (n === 1 ? 0.5 : i / (n - 1)), y = v => T + (H - T - B) * (mx - v) / (mx - mn);
    const nice = v => Math.abs(v) >= 1000 ? (v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mil' : Math.round(v).toString();
    let g = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Saldo no fim de cada mês">';
    const ticks = [mx - span * 0.06, 0, mn + span * 0.06].filter((v, i, a) => a.findIndex(w => Math.abs(w - v) < span * 0.12) === i);
    ticks.forEach(t => { g += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(t) + '" y2="' + y(t) + '" stroke="var(--line)" ' + (t === 0 ? 'stroke-width="1.5"' : 'stroke-dasharray="3 4"') + '/><text x="' + (L - 6) + '" y="' + (y(t) + 4) + '" text-anchor="end">' + nice(t) + '</text>'; });
    const pts = P.meses.map((o, i) => [x(i), y(o.fim)]);
    const area = 'M' + pts.map(p => p.join(',')).join('L') + 'L' + x(n - 1) + ',' + y(Math.max(mn, Math.min(0, mx))) + 'L' + x(0) + ',' + y(Math.max(mn, Math.min(0, mx))) + 'Z';
    g += '<path d="' + area + '" fill="var(--accent)" fill-opacity=".12"/>';
    P.meses.forEach((o, i) => { if (o.min < o.fim - 1) g += '<line x1="' + x(i) + '" x2="' + x(i) + '" y1="' + y(o.fim) + '" y2="' + y(o.min) + '" stroke="' + (o.min < 0 ? 'var(--bad)' : 'var(--ink-3)') + '" stroke-width="2" stroke-dasharray="2 3"/><circle cx="' + x(i) + '" cy="' + y(o.min) + '" r="3" fill="' + (o.min < 0 ? 'var(--bad)' : 'var(--ink-3)') + '"/>'; });
    g += '<path d="M' + pts.map(p => p.join(',')).join('L') + '" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linejoin="round"/>';
    P.meses.forEach((o, i) => { g += '<circle cx="' + x(i) + '" cy="' + y(o.fim) + '" r="' + (i === n - 1 ? 4.5 : 3) + '" fill="' + (o.fim < 0 ? 'var(--bad)' : 'var(--accent)') + '"/>'; if (n <= 12 || i % 2 === 0) g += '<text x="' + x(i) + '" y="' + (H - 8) + '" text-anchor="middle">' + mesNome(o.mes) + '</text>'; });
    g += '</svg><div class="small muted">Linha: saldo no fim do mês. Tracejado: o dia mais apertado do mês.</div>';
    return g;
  }

  /* ---------- FATURAS ---------- */
  function vFaturas(main) {
    const cfg = S.config;
    if (!cfg.cartoes.length) { main.innerHTML = '<section class="card"><p class="empty">Cadastre seus cartões em Ajustes.</p></section>'; return; }
    const abertos = cfg.cartoes.map(c => c.pagaAte ? addM(c.pagaAte, 1) : C.mesHoje).sort();
    if (!S.ui.fatMes) S.ui.fatMes = abertos[0] < C.mesHoje ? abertos[0] : C.mesHoje;
    const mSel = S.ui.fatMes;
    const meses = []; for (let m = addM(C.mesHoje, -2); m <= addM(C.mesHoje, 9); m = addM(m, 1)) meses.push(m);
    let h = '<section class="card"><div class="card-head"><h2>Faturas</h2><span class="muted small">mês de vencimento</span></div><div class="chips">' +
      meses.map(m => { const t = cfg.cartoes.reduce((a, c) => a + (((C.fat[c.nome] || {})[m] || {}).total || 0), 0); return '<button class="chip" data-act="fatmes" data-m="' + m + '" aria-pressed="' + (m === mSel) + '">' + mesNome(m) + ' <span class="num small">' + fmt0(t) + '</span></button>'; }).join('') + '</div>';
    let tot = 0, eu = 0;
    cfg.cartoes.forEach(c => { const f = (C.fat[c.nome] || {})[mSel]; if (f) { tot += f.total; eu += f.pessoas.Eu || 0; } });
    const e = C.proj.est[mSel] && cfg.meta.cartaoDia ? C.proj.est[mSel] : 0;
    h += '<div class="kpis">' + kpi('Total lançado ' + mesNome(mSel), fmt(tot)) + kpi('Sua parte', fmt(eu)) + kpi('Parte de terceiros', fmt(tot - eu)) + (e ? kpi('Estimativa de gastos novos', fmt(e), 'no ' + cfg.meta.cartaoDia) : '') + '</div></section>';
    h += '<div class="grid2">';
    for (const c of cfg.cartoes) {
      const f = (C.fat[c.nome] || {})[mSel] || { total: 0, itens: [], pessoas: {} };
      const venc = dataNoMes(mSel, c.venc);
      const paga = c.pagaAte && mSel <= c.pagaAte;
      const st = paga ? '<span class="pill good">paga</span>' : venc < C.hoje ? '<span class="pill bad">vencida ' + dBR(venc) + '</span>' : '<span class="pill">vence ' + dBR(venc) + '</span>';
      const fech = c.venc > c.fech ? dataNoMes(mSel, c.fech) : dataNoMes(addM(mSel, -1), c.fech);
      h += '<section class="card"><div class="card-head"><h3>' + esc(c.nome) + '</h3>' + st + '</div>' +
        '<div class="num" style="font-size:24px;font-weight:700">' + fmt(f.total) + '</div>' +
        '<div class="small muted">fecha ' + dBR(fech) + ' · ' + f.itens.length + ' itens</div>' +
        (Object.keys(f.pessoas).length > 1 || (Object.keys(f.pessoas)[0] && Object.keys(f.pessoas)[0] !== 'Eu') ? '<div class="chips">' + Object.entries(f.pessoas).map(([p, v]) => '<span class="pill ' + (p === 'Eu' ? 'acc' : 'warn') + '">' + esc(p) + ' ' + fmt(v) + '</span>').join('') + '</div>' : '') +
        (f.itens.length ? '<details><summary>Ver itens</summary><div class="list">' + f.itens.slice().sort((a, b) => (a.l.data || '') < (b.l.data || '') ? 1 : -1).map(it => itemLanc(it.l, '', it)).join('') + '</div></details>' : '') +
        '<div class="btns">' + (paga ? '<button class="btn sm" data-act="despagar" data-c="' + esc(c.nome) + '" data-m="' + mSel + '">Desmarcar paga</button>' : '<button class="btn sm pri" data-act="pagar" data-c="' + esc(c.nome) + '" data-m="' + mSel + '">Marcar como paga</button>') + '</div></section>';
    }
    h += '</div>';
    main.innerHTML = h;
  }

  function itemLanc(l, extra, it) {
    const parc = it ? (it.de > 1 ? it.n + '/' + it.de : '') : (+l.parcelas > 1 ? l.parcelas + 'x' : '');
    return '<div class="item" data-act="editar" data-id="' + esc(l.id) + '"><div class="t">' + esc(l.loja || l.desc || l.categoria || 'Compra') + (l.desc && l.loja ? ' <span class="muted" style="font-weight:400">· ' + esc(l.desc) + '</span>' : '') + '</div>' +
      '<div class="m">' + dBRano(l.data) + ' · ' + esc(l.cartao) + (l.categoria ? ' · ' + esc(l.categoria) : '') + (parc ? ' · <span class="pill">' + parc + '</span>' : '') + (l.pessoa && l.pessoa !== 'Eu' ? ' <span class="pill warn">' + esc(l.pessoa) + '</span>' : '') + (l.conferir && !extra ? ' <span class="pill warn">conferir</span>' : '') + '</div>' +
      '<div class="v' + (+l.valor < 0 ? ' pos' : '') + '">' + fmt(it ? it.valor : l.valor) + '</div>' + (extra || '') + '</div>';
  }

  /* ---------- QUEM DEVE ---------- */
  function devePessoa(p) {
    const byP = C.deve[p.nome] || {}; let agora = 0, futuro = 0; const meses = [];
    Object.keys(byP).sort().forEach(m => {
      if (p.devolveuAte && m <= p.devolveuAte) return;
      const venc = dataNoMes(m, p.dia || 5); const v = byP[m].total;
      if (venc <= C.hoje) agora += v; else futuro += v;
      meses.push({ m, v, venc, itens: byP[m].itens });
    });
    return { agora, futuro, meses };
  }
  function vPessoas(main) {
    const cfg = S.config;
    if (!cfg.pessoas.length) { main.innerHTML = '<section class="card"><p class="empty">Ninguém usa seus cartões. Cadastre pessoas em Ajustes.</p></section>'; return; }
    let h = '<div class="grid2">';
    for (const p of cfg.pessoas) {
      const d = devePessoa(p);
      h += '<section class="card"><div class="card-head"><h2>' + esc(p.nome) + '</h2>' + (d.agora > 0 ? '<span class="pill warn">deve agora ' + fmt(d.agora) + '</span>' : '<span class="pill good">em dia</span>') + '</div>' +
        '<div class="small muted">Devolve dia ' + (p.dia || 5) + ' de cada mês · acertou até ' + mesNome(p.devolveuAte) + '</div>';
      if (d.meses.length) {
        h += '<div class="list">' + d.meses.slice(0, 14).map(x => '<details class="item" style="display:block;cursor:default"><summary style="display:flex;justify-content:space-between;gap:8px"><span>Fatura ' + mesNome(x.m) + (x.venc <= C.hoje ? ' <span class="pill warn">a receber</span>' : '') + '</span><span class="num">' + fmt(x.v) + '</span></summary><div class="list">' +
          x.itens.map(it => itemLanc(it.l, '', it)).join('') + '</div><div class="btns" style="margin-top:6px"><button class="btn sm pri" data-act="recebi" data-p="' + esc(p.nome) + '" data-m="' + x.m + '">Recebi até ' + mesNome(x.m) + '</button></div></details>').join('') + '</div>';
      } else h += '<p class="empty">Nada em aberto.</p>';
      if (p.devolveuAte) h += '<div class="btns"><button class="btn sm" data-act="recebi" data-p="' + esc(p.nome) + '" data-m="' + addM(p.devolveuAte, -1) + '">Desfazer último acerto</button></div>';
      h += '</section>';
    }
    main.innerHTML = h + '</div>';
  }

  /* ---------- GASTOS ---------- */
  function vGastos(main) {
    const inclR = !!S.ui.inclReemb;
    const meses = []; for (let m = addM(C.mesHoje, -4); m <= C.mesHoje; m = addM(m, 1)) meses.push(m);
    const base = meses.slice(1, 4); // 3 meses completos antes do atual
    const tab = {}; // grupo -> cat -> mes -> valor
    const add = (cat, m, v) => { if (!meses.includes(m)) return; const g = grupoDe(cat); ((tab[g] = tab[g] || {})[cat || '(sem categoria)'] = tab[g][cat || '(sem categoria)'] || {})[m] = ((tab[g][cat || '(sem categoria)'] || {})[m] || 0) + v; };
    for (const l of S.lancs.values()) {
      if ((l.pessoa || 'Eu') !== 'Eu' || !l.data) continue;
      if (!inclR && reembolsavel(l.categoria)) continue;
      add(l.categoria, l.data.slice(0, 7), (+l.valor || 0) * Math.max(1, +l.parcelas || 1));
    }
    for (const mv of S.movs.values()) if (mv.valor < 0 && mv.data && (inclR || !reembolsavel(mv.categoria))) add(mv.categoria || 'OUTROS', mv.data.slice(0, 7), -mv.valor);
    const totMes = m => Object.values(tab).reduce((a, g) => a + Object.values(g).reduce((b, c) => b + (c[m] || 0), 0), 0);
    const media = o => base.reduce((a, m) => a + (o[m] || 0), 0) / base.length;
    const grupos = Object.keys(tab).map(g => { const soma = {}; Object.values(tab[g]).forEach(c => meses.forEach(m => soma[m] = (soma[m] || 0) + (c[m] || 0))); return { g, soma, media: media(soma), cats: tab[g] }; }).sort((a, b) => b.media - a.media);
    const mediaTot = base.reduce((a, m) => a + totMes(m), 0) / base.length;
    const meta = +S.config.meta.gastoMensal || 0;
    let h = '<section class="card"><div class="card-head"><h2>Seus gastos no cartão</h2><label class="small"><input type="checkbox" data-act="inclreemb" ' + (inclR ? 'checked' : '') + ' style="width:auto"> incluir caixa de obra</label></div>' +
      '<p class="small muted" style="margin:0">Só compras suas (sem as de terceiros), pelo mês da compra. Parcelado entra pelo valor total.</p>' +
      '<div class="kpis">' + kpi('Média ' + mesNome(base[0]) + ' a ' + mesNome(base[2]), fmt0(mediaTot) + '/mês', meta ? 'meta do dia a dia: ' + fmt0(meta) : '', mediaTot > meta ? 'neg' : 'pos') +
      kpi(mesNome(C.mesHoje) + ' até agora', fmt0(totMes(C.mesHoje)), 'dia ' + (+C.hoje.slice(8)) + ' de ' + diasNoMes(C.mesHoje)) + '</div></section>';
    // ideias de corte
    const cortaveis = grupos.filter(g => ['Comer fora', 'Lazer e assinaturas', 'Compras', 'Carro', 'Outros', 'Sem categoria'].includes(g.g) && g.media > 50);
    if (cortaveis.length) {
      h += '<section class="card"><h2>Onde dá para cortar</h2><div class="list">' + cortaveis.slice(0, 4).map(g => '<div class="item" style="cursor:default"><div class="t">' + esc(g.g) + '</div><div class="m">média ' + fmt0(g.media) + '/mês · cortando 30% sobram</div><div class="v pos">+' + fmt0(g.media * 0.3) + '/mês</div></div>').join('') +
        '</div>' + (C.proj.aSup > 0.5 ? '<div class="hint">Você precisa de <b>' + fmt0(C.proj.aSup) + '/mês</b> para a meta de superávit. Cortar 30% desses grupos dá <b>' + fmt0(cortaveis.slice(0, 4).reduce((a, g) => a + g.media * 0.3, 0)) + '/mês</b>; o resto vem de renda extra.</div>' : '') + '</section>';
    }
    h += '<section class="card"><h2>Por grupo e categoria</h2><div class="tbl-wrap"><table><thead><tr><th>Categoria</th>' + meses.map(m => '<th class="r">' + mesNome(m) + '</th>').join('') + '<th class="r">Média</th></tr></thead><tbody>';
    for (const g of grupos) {
      h += '<tr class="tot"><td>' + esc(g.g) + '</td>' + meses.map(m => '<td class="r num">' + (g.soma[m] ? fmt0(g.soma[m]) : '–') + '</td>').join('') + '<td class="r num">' + fmt0(g.media) + '</td></tr>';
      Object.entries(g.cats).sort((a, b) => media(b[1]) - media(a[1])).forEach(([cat, o]) => {
        h += '<tr><td class="muted" style="padding-left:16px">' + esc(cat) + '</td>' + meses.map(m => '<td class="r num muted">' + (o[m] ? fmt0(o[m]) : '') + '</td>').join('') + '<td class="r num muted">' + fmt0(media(o)) + '</td></tr>';
      });
    }
    h += '<tr class="tot"><td>Total</td>' + meses.map(m => '<td class="r num">' + fmt0(totMes(m)) + '</td>').join('') + '<td class="r num">' + fmt0(mediaTot) + '</td></tr></tbody></table></div></section>';
    main.innerHTML = h;
  }

  /* ---------- LANÇAR ---------- */
  function vLancar(main) {
    const tipo = S.ui.tipo || 'cartao';
    let h = '<section class="card"><div class="seg" role="group">' +
      [['cartao', 'Cartão'], ['entrada', 'Entrada'], ['saida', 'Saída']].map(([k, l]) => '<button data-act="tipo" data-t="' + k + '" aria-pressed="' + (tipo === k) + '">' + l + '</button>').join('') + '</div>' +
      '<form id="fl" autocomplete="off">' + formHTML(tipo, null) + '<div class="btns" style="margin-top:12px"><button class="btn pri" type="submit" style="flex:1">Lançar</button></div></form></section>';
    const q = S.ui.busca || '';
    h += '<section class="card"><div class="card-head"><h2>Lançamentos</h2><span class="small muted">' + S.lancs.size + ' no cartão · ' + S.movs.size + ' entradas/saídas</span></div>' +
      '<input id="busca" type="search" placeholder="Buscar loja, categoria, pessoa, valor…" value="' + esc(q) + '">' + '<div class="list" id="listaL"></div></section>';
    main.innerHTML = h;
    ligarForm(document.getElementById('fl'), tipo, null);
    const b = document.getElementById('busca');
    b.addEventListener('input', () => { S.ui.busca = b.value; preencherLista(); });
    preencherLista();
  }
  function preencherLista() {
    const el = document.getElementById('listaL'); if (!el) return;
    const q = (S.ui.busca || '').toLowerCase().trim();
    let todos = [...S.lancs.values()].map(l => ({ k: 'l', o: l, d: l.data || '' })).concat([...S.movs.values()].map(m => ({ k: 'm', o: m, d: m.data || '' })));
    if (q) todos = todos.filter(x => [x.o.loja, x.o.desc, x.o.categoria, x.o.pessoa, x.o.cartao, String(x.o.valor).replace('.', ','), dBRano(x.o.data)].join(' ').toLowerCase().includes(q));
    todos.sort((a, b) => a.d < b.d ? 1 : a.d > b.d ? -1 : 0);
    const mostrar = todos.slice(0, q ? 200 : 60);
    el.innerHTML = mostrar.length ? mostrar.map(x => x.k === 'l' ? itemLanc(x.o) :
      '<div class="item" data-act="editarmov" data-id="' + esc(x.o.id) + '"><div class="t">' + esc(x.o.desc || 'Sem descrição') + '</div><div class="m">' + dBRano(x.o.data) + ' · ' + (x.o.valor > 0 ? 'entrada' : 'saída fora do cartão') + (x.o.data > hojeISO() ? ' <span class="pill acc">prevista</span>' : '') + '</div><div class="v ' + (x.o.valor > 0 ? 'pos' : 'neg') + '">' + fmt(x.o.valor) + '</div></div>').join('') + (todos.length > mostrar.length ? '<p class="small muted">Mostrando ' + mostrar.length + ' de ' + todos.length + '. Use a busca.</p>' : '') : '<p class="empty">Nada encontrado.</p>';
  }

  function opcoesCategoria(sel) {
    const gr = {};
    S.config.categorias.forEach(c => (gr[c.grupo || grupoPadrao(c.nome)] = gr[c.grupo || grupoPadrao(c.nome)] || []).push(c.nome));
    let h = '<option value="">—</option>';
    Object.keys(gr).sort().forEach(g => { h += '<optgroup label="' + esc(g) + '">' + gr[g].sort().map(n => '<option' + (n === sel ? ' selected' : '') + '>' + esc(n) + '</option>').join('') + '</optgroup>'; });
    if (sel && !S.config.categorias.some(c => c.nome === sel)) h += '<option selected>' + esc(sel) + '</option>';
    return h;
  }
  function formHTML(tipo, o) {
    o = o || {};
    const hoje = hojeISO();
    const v = o.valor != null ? String(Math.abs(o.valor)).replace('.', ',') : '';
    let h = '<div style="display:flex;flex-direction:column;gap:12px;margin-top:12px">' +
      '<label class="f">Valor' + (tipo === 'cartao' ? ' (da parcela, ou o total se marcar abaixo)' : '') + '<input name="valor" class="valor-in" inputmode="decimal" placeholder="0,00" value="' + esc(v) + '" required></label>';
    if (tipo === 'cartao') {
      const ultC = o.cartao || lerLS('fin-ultcartao') || (S.config.cartoes[0] || {}).nome;
      const pess = ['Eu'].concat(S.config.pessoas.map(p => p.nome));
      h += '<div class="row"><label class="f">Data da compra<input name="data" type="date" value="' + esc(o.data || hoje) + '" required></label>' +
        '<label class="f">Parcelas<input name="parcelas" type="number" min="1" max="48" inputmode="numeric" value="' + esc(o.parcelas || 1) + '"></label></div>' +
        '<label class="small" style="display:flex;gap:6px;align-items:center"><input type="checkbox" name="total" style="width:auto"> o valor digitado é o total da compra (divide pelas parcelas)</label>' +
        '<div class="f"><span class="small" style="font-weight:600;color:var(--ink-2)">Cartão</span><div class="chips" data-grp="cartao">' + S.config.cartoes.map(c => '<button type="button" class="chip" data-v="' + esc(c.nome) + '" aria-pressed="' + (c.nome === ultC) + '">' + esc(c.nome) + '</button>').join('') + '</div><input type="hidden" name="cartao" value="' + esc(ultC || '') + '"></div>' +
        '<div class="f"><span class="small" style="font-weight:600;color:var(--ink-2)">Quem usou</span><div class="chips" data-grp="pessoa">' + pess.map(p => '<button type="button" class="chip" data-v="' + esc(p) + '" aria-pressed="' + (p === (o.pessoa || 'Eu')) + '">' + esc(p) + '</button>').join('') + '</div><input type="hidden" name="pessoa" value="' + esc(o.pessoa || 'Eu') + '"></div>' +
        '<div class="row"><label class="f">Loja<input name="loja" list="dl-lojas" value="' + esc(o.loja || '') + '" placeholder="ex.: Frangolândia"></label>' +
        '<label class="f">Categoria<select name="categoria">' + opcoesCategoria(o.categoria) + '</select></label></div>' +
        '<label class="f">Descrição (opcional)<input name="desc" value="' + esc(o.desc || '') + '" placeholder="ex.: mercantil"></label>' +
        '<details' + (o.fatura1 ? ' open' : '') + '><summary class="small">Banco colocou em outra fatura?</summary><label class="f" style="margin-top:6px">1ª fatura (mês de vencimento)<input name="fatura1" type="month" value="' + esc(o.fatura1 || '') + '"></label></details>' +
        '<div class="hint" data-info>—</div>' +
        '<datalist id="dl-lojas">' + lojasFreq().map(l => '<option value="' + esc(l) + '">').join('') + '</datalist>';
    } else {
      h += '<div class="row"><label class="f">Data' + (tipo === 'entrada' ? ' (futura = previsão)' : '') + '<input name="data" type="date" value="' + esc(o.data || hoje) + '" required></label>' +
        (tipo === 'saida' ? '<label class="f">Categoria<select name="categoria">' + opcoesCategoria(o.categoria) + '</select></label>' : '') + '</div>' +
        '<label class="f">Descrição<input name="desc" list="dl-mov" value="' + esc(o.desc || '') + '" required placeholder="' + (tipo === 'entrada' ? 'ex.: Uber, 13º salário, reembolso caixa de obra' : 'ex.: Pix conserto') + '"></label>' +
        '<label class="f">Observação<input name="obs" value="' + esc(o.obs || '') + '"></label>' +
        '<datalist id="dl-mov">' + [...new Set([...S.movs.values()].filter(m => (m.valor > 0) === (tipo === 'entrada')).map(m => m.desc).concat(tipo === 'entrada' ? ['Uber', '13º salário (1ª parcela)', '13º salário (2ª parcela)', 'Reembolso caixa de obra', 'Alimentação', 'Salário extra (diferença)'] : []))].map(d => '<option value="' + esc(d) + '">').join('') + '</datalist>';
    }
    if (o.conferir) h += '<div class="verdict warn" style="padding:10px 12px"><span class="small"><b>Conferir:</b> ' + esc(o.conferir) + '</span><label class="small" style="display:flex;gap:6px;align-items:center"><input type="checkbox" name="conferido" style="width:auto"> já conferi, pode tirar o aviso</label></div>';
    return h + '</div>';
  }
  function lojasFreq() {
    const f = {}; for (const l of S.lancs.values()) if (l.loja) f[l.loja] = (f[l.loja] || 0) + 1;
    return Object.keys(f).sort((a, b) => f[b] - f[a]).slice(0, 300);
  }
  function ligarForm(form, tipo, orig, aoSalvar) {
    form.querySelectorAll('.chips[data-grp]').forEach(gr => gr.addEventListener('click', e => {
      const b = e.target.closest('.chip'); if (!b) return;
      gr.querySelectorAll('.chip').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      form.elements[gr.dataset.grp].value = b.dataset.v; info();
    }));
    let catMexida = !!(orig && orig.categoria);
    if (form.elements.categoria) form.elements.categoria.addEventListener('change', () => { catMexida = true; });
    if (form.elements.loja) form.elements.loja.addEventListener('change', () => {
      if (catMexida) return; const lj = form.elements.loja.value.trim().toUpperCase();
      const ult = [...S.lancs.values()].filter(l => (l.loja || '').toUpperCase() === lj && l.categoria).sort((a, b) => (a.data < b.data ? 1 : -1))[0];
      if (ult) form.elements.categoria.value = ult.categoria;
    });
    function info() {
      const el = form.querySelector('[data-info]'); if (!el) return;
      const d = form.elements.data.value, c = form.elements.cartao.value, n = Math.max(1, +form.elements.parcelas.value || 1);
      let v = parseValor(form.elements.valor.value); if (form.elements.total.checked && v) v = v / n;
      const f = form.elements.fatura1.value || faturaCalc(d, c); const cc = cartaoPor(c);
      el.innerHTML = f && cc ? 'Cai na fatura de <b>' + mesNome(f) + '</b> do ' + esc(c) + ' (vence ' + dBR(dataNoMes(f, cc.venc)) + ')' + (n > 1 ? ' até <b>' + mesNome(addM(f, n - 1)) + '</b>' : '') + (v ? ' · ' + n + 'x de <b>' + fmt(v) + '</b>' : '') : 'Escolha o cartão e a data.';
    }
    if (tipo === 'cartao') { ['input', 'change'].forEach(ev => form.addEventListener(ev, info)); info(); }
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const F = form.elements; let v = parseValor(F.valor.value);
      if (!isFinite(v) || v === 0) { toast('Digite o valor.'); F.valor.focus(); return; }
      const botao = form.querySelector('button[type=submit]'); if (botao) botao.disabled = true;
      let ok;
      if (tipo === 'cartao') {
        if (!F.cartao.value) { toast('Escolha o cartão.'); if (botao) botao.disabled = false; return; }
        const n = Math.max(1, Math.round(+F.parcelas.value || 1));
        if (F.total.checked) v = r2(v / n);
        const l = Object.assign({}, orig || {}, {
          id: (orig && orig.id) || novoId('l'), data: F.data.value, cartao: F.cartao.value, pessoa: F.pessoa.value || 'Eu',
          categoria: F.categoria.value, loja: F.loja.value.trim().toUpperCase(), desc: F.desc.value.trim().toUpperCase(),
          valor: r2(v), parcelas: n, fatura1: F.fatura1.value || null
        });
        if (F.conferido && F.conferido.checked) delete l.conferir;
        gravLS('fin-ultcartao', l.cartao);
        ok = await guardar(() => salvarLancs([l]), (orig ? 'Alterado' : 'Lançado') + ' · fatura ' + mesNome(faturaDe(l)) + ' do ' + l.cartao);
      } else {
        const m = Object.assign({}, orig || {}, {
          id: (orig && orig.id) || novoId('m'), data: F.data.value, desc: F.desc.value.trim(), obs: F.obs.value.trim(),
          categoria: F.categoria ? F.categoria.value : '', valor: r2(Math.abs(v) * (tipo === 'entrada' ? 1 : -1))
        });
        ok = await guardar(() => salvarMov(m), (orig ? 'Alterado' : 'Lançado') + (m.data > hojeISO() ? ' como previsão' : ''));
      }
      if (botao) botao.disabled = false;
      if (ok && aoSalvar) aoSalvar();
    });
  }

  /* ---------- diálogos ---------- */
  function dialogo(html) {
    const d = document.createElement('dialog'); d.innerHTML = '<div class="card">' + html + '</div>';
    document.body.appendChild(d); d.addEventListener('close', () => d.remove());
    d.addEventListener('click', e => { if (e.target === d) d.close(); });
    d.showModal(); return d;
  }
  function editarLanc(id) {
    const l = S.lancs.get(id); if (!l) return;
    const d = dialogo('<div class="card-head"><h2>Editar compra</h2><button class="btn sm" data-x>Fechar</button></div><form autocomplete="off">' + formHTML('cartao', l) +
      '<div class="btns" style="margin-top:12px"><button class="btn pri" type="submit" style="flex:1">Salvar</button><button class="btn bad" type="button" data-del>Apagar</button></div></form>');
    d.querySelector('[data-x]').onclick = () => d.close();
    ligarForm(d.querySelector('form'), 'cartao', l, () => d.close());
    botaoApagar(d.querySelector('[data-del]'), async () => { if (await guardar(async () => { await DB.del([id]); S.lancs.delete(id); }, 'Apagado')) d.close(); });
  }
  function editarMov(id) {
    const m = S.movs.get(id); if (!m) return;
    const tipo = m.valor > 0 ? 'entrada' : 'saida';
    const d = dialogo('<div class="card-head"><h2>Editar ' + (tipo === 'entrada' ? 'entrada' : 'saída') + '</h2><button class="btn sm" data-x>Fechar</button></div><form autocomplete="off">' + formHTML(tipo, m) +
      '<div class="btns" style="margin-top:12px"><button class="btn pri" type="submit" style="flex:1">Salvar</button><button class="btn bad" type="button" data-del>Apagar</button></div></form>');
    d.querySelector('[data-x]').onclick = () => d.close();
    ligarForm(d.querySelector('form'), tipo, m, () => d.close());
    botaoApagar(d.querySelector('[data-del]'), async () => { if (await guardar(async () => { await DB.del([id]); S.movs.delete(id); }, 'Apagado')) d.close(); });
  }
  function botaoApagar(b, fn) {
    let armado = false;
    b.addEventListener('click', () => { if (!armado) { armado = true; b.textContent = 'Toque de novo para apagar'; setTimeout(() => { armado = false; b.textContent = 'Apagar'; }, 3500); return; } fn(); });
  }
  function dialogoSaldo() {
    const s = S.config.saldo;
    const d = dialogo('<div class="card-head"><h2>Saldo da conta</h2><button class="btn sm" data-x>Fechar</button></div>' +
      '<p class="small muted" style="margin:0">Digite o saldo que aparece agora no app do banco. Tudo até esta data passa a ser passado; a previsão recomeça daqui.</p>' +
      '<form><div style="display:flex;flex-direction:column;gap:10px"><label class="f">Saldo<input name="valor" class="valor-in" inputmode="decimal" value="' + esc(String(s.valor).replace('.', ',')) + '"></label>' +
      '<label class="f">Data<input name="data" type="date" value="' + hojeISO() + '"></label><button class="btn pri" type="submit">Salvar saldo</button></div></form>');
    d.querySelector('[data-x]').onclick = () => d.close();
    d.querySelector('form').addEventListener('submit', async e => {
      e.preventDefault(); const v = parseValor(e.target.elements.valor.value);
      if (!isFinite(v)) { toast('Valor inválido'); return; }
      S.config.saldo = { valor: r2(v), data: e.target.elements.data.value || hojeISO() };
      if (await guardar(salvarConfig, 'Saldo atualizado')) d.close();
    });
  }
  function dialogoMes(m) {
    const o = C.proj.meses.find(x => x.mes === m); if (!o) return;
    const d = dialogo('<div class="card-head"><h2>' + mesNome(m) + '</h2><button class="btn sm" data-x>Fechar</button></div>' +
      '<div class="kpis">' + kpi('Entra', fmt(o.ent), '', 'pos') + kpi('Sai', fmt(o.sai), '', 'neg') + kpi('Saldo no fim', fmt(o.fim), '', o.fim < 0 ? 'neg' : '') + '</div>' +
      '<div class="tbl-wrap"><table><thead><tr><th>Dia</th><th>O quê</th><th class="r">Valor</th><th class="r">Saldo</th></tr></thead><tbody>' +
      (o.eventos.length ? o.eventos.map(e => '<tr><td class="num">' + dBR(e.data) + '</td><td>' + esc(e.desc) + (e.atrasado ? ' <span class="pill warn">atrasado</span>' : '') + '</td><td class="r num ' + (e.valor < 0 ? 'neg' : 'pos') + '">' + fmt(e.valor) + '</td><td class="r num ' + (e.saldo < 0 ? 'neg' : '') + '">' + fmt(e.saldo) + '</td></tr>').join('') : '<tr><td colspan="4" class="empty">Nada previsto.</td></tr>') +
      '</tbody></table></div>');
    d.querySelector('[data-x]').onclick = () => d.close();
  }

  /* ---------- INVESTIR ---------- */
  const TIPOS_INV = ['Reserva de emergência', 'Poupança', 'CDB / LCI / LCA', 'Tesouro Direto', 'Fundos', 'Ações / FIIs', 'Previdência', 'Cripto', 'Outro'];
  const invPor = id => S.config.investimentos.find(i => i.id === id);
  function invResumo(iv) {
    let atual = 0, aport = 0, ultSaldo = null;
    const hs = (iv.hist || []).map((h, i) => Object.assign({ i }, h)).sort((a, b) => a.data < b.data ? -1 : a.data > b.data ? 1 : a.i - b.i);
    for (const h of hs) {
      if (h.tipo === 'aporte') { atual += h.valor; aport += h.valor; }
      else if (h.tipo === 'resgate') { atual -= h.valor; aport -= h.valor; }
      else if (h.tipo === 'saldo') { if (atual === 0 && aport === 0) aport = h.valor; /* valor que já existia = aplicado */ atual = h.valor; ultSaldo = h.data; }
    }
    return { atual: r2(atual), aport: r2(aport), rend: r2(atual - aport), ultSaldo, hs };
  }
  function vInvestir(main) {
    const cfg = S.config, L = cfg.investimentos;
    const R = L.map(iv => Object.assign({ iv }, invResumo(iv)));
    const tot = R.reduce((a, x) => a + x.atual, 0), aport = R.reduce((a, x) => a + x.aport, 0), rend = tot - aport;
    const plan = L.filter(i => !i.encerrado).reduce((a, i) => a + (+i.aporteMensal || 0), 0);
    const fixos = cfg.contas.filter(c => !c.ultima || c.ultima >= C.mesHoje).reduce((a, c) => a + (+c.valor || 0), 0);
    const custoMes = fixos + (+cfg.meta.gastoMensal || 0);
    const reserva = R.filter(x => x.iv.tipo === 'Reserva de emergência').reduce((a, x) => a + x.atual, 0);
    let h = '<section class="card"><div class="card-head"><h2>Investimentos</h2><button class="btn sm pri" data-act="invnovo">+ Novo investimento</button></div>' +
      '<div class="kpis">' + kpi('Total hoje', fmt(tot)) + kpi('Você aplicou', fmt(aport), 'aportes menos resgates') +
      kpi('Rendimento', fmt(rend), aport > 0 ? (rend / aport * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '% sobre o aplicado' : '', rend < 0 ? 'neg' : 'pos') +
      kpi('Aporte planejado', fmt0(plan) + '/mês', 'meta de superávit: ' + fmt0(cfg.meta.superavit) + '/mês', plan >= (+cfg.meta.superavit || 0) && plan > 0 ? 'pos' : '') + '</div>' +
      '<div class="hint"><b>Reserva de emergência sugerida:</b> 6 meses do seu custo fixo (contas ' + fmt0(fixos) + ' + dia a dia ' + fmt0(cfg.meta.gastoMensal) + ' = ' + fmt0(custoMes) + '/mês) ≈ <b>' + fmt0(custoMes * 6) + '</b>. ' +
      (reserva > 0 ? 'Você tem ' + fmt0(reserva) + ' (' + Math.round(reserva / (custoMes * 6) * 100) + '%).' : 'Comece por ela: liquidez diária, sem risco (CDB de liquidez diária, Tesouro Selic).') +
      ' O aporte planejado entra na previsão do Painel como saída da conta no dia escolhido.</div></section>';
    if (!L.length) {
      h += '<section class="card"><p class="empty">Nenhum investimento ainda. Toque em <b>+ Novo investimento</b> para cadastrar a reserva de emergência ou o que já tiver aplicado.</p></section>';
      main.innerHTML = h; return;
    }
    h += '<div class="grid2">';
    for (const x of R) {
      const iv = x.iv, meta = +iv.meta || 0;
      const pct = meta > 0 ? Math.min(100, x.atual / meta * 100) : 0;
      let ritmo = '';
      if (meta > x.atual && +iv.aporteMensal > 0 && !iv.encerrado) { const n = Math.ceil((meta - x.atual) / iv.aporteMensal); ritmo = ' · no ritmo planejado chega em ' + mesNome(addM(C.mesHoje, n)) + ' (' + n + (n === 1 ? ' mês' : ' meses') + ')'; }
      h += '<section class="card"><div class="card-head"><h3>' + esc(iv.nome) + '</h3><span class="pill ' + (iv.encerrado ? '' : 'acc') + '">' + esc(iv.encerrado ? 'encerrado' : iv.tipo || 'Outro') + '</span></div>' +
        '<div class="small muted">' + esc([iv.instituicao, +iv.aporteMensal > 0 && !iv.encerrado ? 'aporta ' + fmt0(iv.aporteMensal) + ' todo dia ' + (iv.diaAporte || 5) : ''].filter(Boolean).join(' · ') || 'Sem aporte planejado') + '</div>' +
        '<div class="num" style="font-size:24px;font-weight:700">' + fmt(x.atual) + '</div>' +
        '<div class="small muted">aplicado ' + fmt(x.aport) + ' · rendimento <span class="' + (x.rend < 0 ? 'neg' : 'pos') + '">' + fmt(x.rend) + '</span>' + (x.ultSaldo ? ' · saldo conferido em ' + dBRano(x.ultSaldo) : '') + '</div>' +
        (meta > 0 ? '<div class="bar"><i style="width:' + pct.toFixed(1) + '%"></i></div><div class="small muted">' + Math.round(pct) + '% da meta de ' + fmt0(meta) + (meta > x.atual ? ' · faltam ' + fmt0(meta - x.atual) : ' · meta atingida') + ritmo + '</div>' : '') +
        '<div class="btns"><button class="btn sm pri" data-act="invmov" data-id="' + esc(iv.id) + '" data-t="aporte">Aporte</button><button class="btn sm" data-act="invmov" data-id="' + esc(iv.id) + '" data-t="resgate">Resgate</button>' +
        '<button class="btn sm" data-act="invmov" data-id="' + esc(iv.id) + '" data-t="saldo">Atualizar saldo</button><button class="btn sm" data-act="invedit" data-id="' + esc(iv.id) + '">Editar</button></div>' +
        (x.hs.length ? '<details><summary class="small">Histórico (' + x.hs.length + ')</summary><div class="list">' + x.hs.slice().reverse().map(e =>
          '<div class="item" data-act="invh" data-id="' + esc(iv.id) + '" data-i="' + e.i + '"><div class="t">' + (e.tipo === 'aporte' ? 'Aporte' : e.tipo === 'resgate' ? 'Resgate' : 'Saldo conferido') + '</div><div class="m">' + dBRano(e.data) + (e.obs ? ' · ' + esc(e.obs) : '') + '</div><div class="v ' + (e.tipo === 'resgate' ? 'neg' : e.tipo === 'aporte' ? 'pos' : '') + '">' + (e.tipo === 'resgate' ? '-' : '') + fmt(e.valor) + '</div></div>').join('') + '</div></details>' : '') +
        '</section>';
    }
    main.innerHTML = h + '</div>';
  }
  function dialogoInv(iv) {
    const o = iv || { tipo: TIPOS_INV[0], diaAporte: 5 };
    const d = dialogo('<div class="card-head"><h2>' + (iv ? 'Editar investimento' : 'Novo investimento') + '</h2><button class="btn sm" data-x>Fechar</button></div><form autocomplete="off"><div style="display:flex;flex-direction:column;gap:10px">' +
      '<label class="f">Nome<input name="nome" required value="' + esc(o.nome || '') + '" placeholder="ex.: Reserva no Nubank"></label>' +
      '<div class="row"><label class="f">Tipo<select name="tipo">' + TIPOS_INV.map(t => '<option' + (t === o.tipo ? ' selected' : '') + '>' + t + '</option>').join('') + '</select></label>' +
      '<label class="f">Onde está<input name="instituicao" value="' + esc(o.instituicao || '') + '" placeholder="ex.: Nubank, Inter, XP"></label></div>' +
      '<div class="row"><label class="f">Meta (opcional)<input name="meta" inputmode="decimal" value="' + esc(o.meta ? String(o.meta).replace('.', ',') : '') + '" placeholder="ex.: 15.000"></label>' +
      '<label class="f">Aporte por mês<input name="aporteMensal" inputmode="decimal" value="' + esc(o.aporteMensal ? String(o.aporteMensal).replace('.', ',') : '') + '" placeholder="0"></label>' +
      '<label class="f">Dia do aporte<input name="diaAporte" type="number" min="1" max="31" value="' + esc(o.diaAporte || 5) + '"></label></div>' +
      (iv ? '' : '<label class="f">Quanto já tem aplicado hoje (opcional)<input name="inicial" inputmode="decimal" placeholder="0,00"></label>') +
      (iv ? '<label class="small" style="display:flex;gap:6px;align-items:center"><input type="checkbox" name="encerrado" style="width:auto"' + (o.encerrado ? ' checked' : '') + '> encerrado (some da previsão e do aporte planejado)</label>' : '') +
      '<div class="btns"><button class="btn pri" type="submit" style="flex:1">Salvar</button>' + (iv ? '<button class="btn bad" type="button" data-del>Apagar</button>' : '') + '</div></div></form>');
    d.querySelector('[data-x]').onclick = () => d.close();
    d.querySelector('form').addEventListener('submit', async e => {
      e.preventDefault(); const F = e.target.elements;
      const novo = Object.assign(iv || { id: novoId('i'), hist: [] }, {
        nome: F.nome.value.trim(), tipo: F.tipo.value, instituicao: F.instituicao.value.trim(),
        meta: r2(parseValor(F.meta.value) || 0), aporteMensal: r2(parseValor(F.aporteMensal.value) || 0), diaAporte: Math.min(31, Math.max(1, +F.diaAporte.value || 5))
      });
      if (F.encerrado) novo.encerrado = F.encerrado.checked;
      if (!iv) {
        const ini = parseValor(F.inicial.value);
        if (isFinite(ini) && ini > 0) novo.hist.push({ tipo: 'saldo', data: hojeISO(), valor: r2(ini), obs: 'saldo inicial' });
        novo.aporteAte = C.mesHoje; // aporte planejado começa no mês que vem
        S.config.investimentos.push(novo);
      }
      if (await guardar(salvarConfig, 'Investimento salvo')) d.close();
    });
    if (iv) botaoApagar(d.querySelector('[data-del]'), async () => {
      S.config.investimentos = S.config.investimentos.filter(x => x.id !== iv.id);
      if (await guardar(salvarConfig, 'Investimento apagado')) d.close();
    });
  }
  function dialogoInvMov(iv, tipo, idx) {
    const e = idx != null ? iv.hist[idx] : null; if (e) tipo = e.tipo;
    const tit = { aporte: 'Aporte', resgate: 'Resgate', saldo: 'Atualizar saldo' }[tipo];
    const dica = { aporte: 'Dinheiro que saiu da conta para o investimento.', resgate: 'Dinheiro que voltou do investimento para a conta.', saldo: 'O valor total que o app do banco mostra hoje (com rendimento). Serve para calcular quanto rendeu.' }[tipo];
    const d = dialogo('<div class="card-head"><h2>' + tit + ' · ' + esc(iv.nome) + '</h2><button class="btn sm" data-x>Fechar</button></div><p class="small muted" style="margin:0">' + dica + '</p>' +
      '<form autocomplete="off"><div style="display:flex;flex-direction:column;gap:10px"><label class="f">Valor<input name="valor" class="valor-in" inputmode="decimal" required value="' + esc(e ? String(e.valor).replace('.', ',') : '') + '" placeholder="0,00"></label>' +
      '<div class="row"><label class="f">Data<input name="data" type="date" value="' + esc(e ? e.data : hojeISO()) + '"></label><label class="f">Observação<input name="obs" value="' + esc(e ? e.obs || '' : '') + '"></label></div>' +
      '<div class="btns"><button class="btn pri" type="submit" style="flex:1">Salvar</button>' + (e ? '<button class="btn bad" type="button" data-del>Apagar</button>' : '') + '</div></div></form>');
    d.querySelector('[data-x]').onclick = () => d.close();
    d.querySelector('form').addEventListener('submit', async ev => {
      ev.preventDefault(); const F = ev.target.elements; const v = parseValor(F.valor.value);
      if (!isFinite(v) || v <= 0) { toast('Digite o valor.'); return; }
      const reg = { tipo, data: F.data.value || hojeISO(), valor: r2(v), obs: F.obs.value.trim() };
      iv.hist = iv.hist || [];
      if (e) iv.hist[idx] = reg; else iv.hist.push(reg);
      if (tipo === 'aporte' && reg.data.slice(0, 7) > (iv.aporteAte || '')) iv.aporteAte = reg.data.slice(0, 7); // aporte do mês feito
      if (await guardar(salvarConfig, tit + ' registrado')) d.close();
    });
    if (e) botaoApagar(d.querySelector('[data-del]'), async () => { iv.hist.splice(idx, 1); if (await guardar(salvarConfig, 'Apagado')) d.close(); });
  }

  /* ---------- AJUSTES ---------- */
  const LISTAS = {
    receitas: { t: 'Receitas mensais', d: 'Caem todo mês no mesmo dia.', campos: [['nome', 'Descrição', 'text'], ['dia', 'Dia', 'number'], ['valor', 'Valor', 'money']] },
    semanais: { t: 'Receitas semanais', d: 'Ex.: Uber. Use a média por semana.', campos: [['nome', 'Descrição', 'text'], ['diaSemana', 'Dia', 'semana'], ['valor', 'Média/semana', 'money']] },
    contas: { t: 'Contas fixas (fora do cartão)', d: '“Paga até” = último mês pago. Última parcela vazia = sem fim.', campos: [['nome', 'Conta', 'text'], ['dia', 'Vence dia', 'number'], ['valor', 'Valor', 'money'], ['ultima', 'Última parcela', 'month'], ['pagaAte', 'Paga até', 'month']] },
    cartoes: { t: 'Cartões', d: 'Fechamento e vencimento conforme o app do banco.', campos: [['nome', 'Cartão', 'text'], ['fech', 'Fecha dia', 'number'], ['venc', 'Vence dia', 'number'], ['pagaAte', 'Fatura paga até', 'month']], renomeia: 'cartao' },
    pessoas: { t: 'Pessoas que usam seus cartões', d: 'Dia em que costumam devolver e até qual fatura já acertaram.', campos: [['nome', 'Pessoa', 'text'], ['dia', 'Devolve dia', 'number'], ['devolveuAte', 'Acertou até', 'month']], renomeia: 'pessoa' },
    categorias: { t: 'Categorias', d: 'Grupo serve para o resumo de gastos. Reembolsável = não entra nos seus gastos (ex.: caixa de obra).', campos: [['nome', 'Categoria', 'text'], ['grupo', 'Grupo', 'text'], ['reembolsavel', 'Reembolsável', 'check']], renomeia: 'categoria' }
  };
  function vConfig(main) {
    const cfg = S.config, m = cfg.meta;
    let h = '<section class="card"><h2>Metas</h2><form id="fmeta"><div class="row">' +
      '<label class="f">Gasto do dia a dia por mês<input name="gastoMensal" inputmode="decimal" value="' + esc(String(m.gastoMensal).replace('.', ',')) + '"></label>' +
      '<label class="f">Cartão do dia a dia<select name="cartaoDia"><option value="">—</option>' + cfg.cartoes.map(c => '<option' + (c.nome === m.cartaoDia ? ' selected' : '') + '>' + esc(c.nome) + '</option>').join('') + '</select></label>' +
      '<label class="f">Superávit desejado por mês<input name="superavit" inputmode="decimal" value="' + esc(String(m.superavit).replace('.', ',')) + '"></label>' +
      '<label class="f">Meses de previsão<input name="horizonte" type="number" min="3" max="24" value="' + esc(m.horizonte) + '"></label>' +
      '</div><div class="btns" style="margin-top:10px"><button class="btn pri sm" type="submit">Salvar metas</button></div></form></section>';
    for (const k in LISTAS) h += '<section class="card"><details' + (S.ui.abertos && S.ui.abertos[k] ? ' open' : '') + ' data-k="' + k + '"><summary>' + LISTAS[k].t + ' <span class="pill">' + cfg[k].length + '</span></summary><p class="small muted">' + LISTAS[k].d + '</p>' + editorLista(k) + '</details></section>';
    h += '<section class="card"><h2>Dados</h2><div class="btns"><button class="btn sm" data-act="exportar">Baixar backup (.json)</button><label class="btn sm" style="cursor:pointer">Importar arquivo…<input type="file" id="imp" accept=".json,application/json" hidden></label></div>' +
      '<p class="small muted" style="margin:0">O backup traz tudo: compras, entradas, saídas e ajustes. Importar junta o arquivo com o que já existe (mesmo código = substitui).</p></section>';
    h += '<section class="card"><h2>Conta</h2><p class="small muted" style="margin:0">' + (LOCAL ? 'Modo local: os dados ficam só neste navegador. Preencha o config.js com o Supabase para sincronizar.' : 'Conectado como ' + esc(S.user && S.user.email)) + '</p>' + (LOCAL ? '' : '<div class="btns"><button class="btn sm" data-act="sair">Sair</button></div>') + '</section>';
    main.innerHTML = h;
    main.querySelectorAll('details[data-k]').forEach(d => d.addEventListener('toggle', () => { S.ui.abertos = S.ui.abertos || {}; S.ui.abertos[d.dataset.k] = d.open; }));
    document.getElementById('fmeta').addEventListener('submit', e => {
      e.preventDefault(); const F = e.target.elements;
      cfg.meta = { gastoMensal: r2(parseValor(F.gastoMensal.value) || 0), cartaoDia: F.cartaoDia.value, superavit: r2(parseValor(F.superavit.value) || 0), horizonte: Math.max(3, Math.min(24, +F.horizonte.value || 12)) };
      guardar(salvarConfig, 'Metas salvas');
    });
    document.getElementById('imp').addEventListener('change', importarArquivo);
  }
  function editorLista(k) {
    const L = LISTAS[k], itens = S.config[k];
    const cel = (c, val) => {
      const [n, , t] = c;
      if (t === 'check') return '<input type="checkbox" data-f="' + n + '" ' + (val ? 'checked' : '') + ' style="width:auto">';
      if (t === 'semana') return '<select data-f="' + n + '">' + SEM.map((s, i) => '<option value="' + i + '"' + (+val === i ? ' selected' : '') + '>' + s + '</option>').join('') + '</select>';
      if (t === 'money') return '<input data-f="' + n + '" inputmode="decimal" value="' + esc(val == null ? '' : String(val).replace('.', ',')) + '" style="min-width:90px">';
      if (t === 'number') return '<input data-f="' + n + '" type="number" min="1" max="31" value="' + esc(val == null ? '' : val) + '" style="min-width:64px">';
      if (t === 'month') return '<input data-f="' + n + '" type="month" value="' + esc(val || '') + '" style="min-width:130px">';
      return '<input data-f="' + n + '" value="' + esc(val || '') + '" style="min-width:120px">';
    };
    const linha = (it, i) => '<tr data-orig="' + esc(it ? it.nome : '') + '">' + L.campos.map(c => '<td>' + cel(c, it ? it[c[0]] : (c[2] === 'semana' ? 1 : '')) + '</td>').join('') + '<td><button class="btn sm" type="button" data-act="rmlinha" aria-label="Remover">×</button></td></tr>';
    return '<form data-lista="' + k + '"><div class="tbl-wrap"><table><thead><tr>' + L.campos.map(c => '<th>' + c[1] + '</th>').join('') + '<th></th></tr></thead><tbody>' +
      itens.map(linha).join('') + '</tbody></table></div><template>' + linha(null) + '</template><div class="btns" style="margin-top:8px"><button class="btn sm" type="button" data-act="addlinha">+ Linha</button><button class="btn sm pri" type="submit">Salvar</button></div></form>';
  }
  async function salvarLista(form) {
    const k = form.dataset.lista, L = LISTAS[k];
    const novos = [], renomes = {};
    form.querySelectorAll('tbody tr').forEach(tr => {
      const o = {};
      L.campos.forEach(([n, , t]) => {
        const el = tr.querySelector('[data-f="' + n + '"]');
        if (t === 'check') o[n] = el.checked;
        else if (t === 'money') o[n] = r2(parseValor(el.value) || 0);
        else if (t === 'number' || t === 'semana') o[n] = el.value === '' ? null : +el.value;
        else if (t === 'month') o[n] = el.value || null;
        else o[n] = el.value.trim();
      });
      if (k === 'categorias' && o.nome) { o.nome = o.nome.toUpperCase(); if (!o.grupo) o.grupo = grupoPadrao(o.nome); }
      if (!o.nome) return;
      const orig = tr.dataset.orig; if (orig && orig !== o.nome) renomes[orig] = o.nome;
      novos.push(o);
    });
    const muda = [];
    if (L.renomeia && Object.keys(renomes).length) {
      for (const l of S.lancs.values()) { const v = l[L.renomeia]; if (renomes[v]) { const c = Object.assign({}, l); c[L.renomeia] = renomes[v]; muda.push(c); } }
      if (k === 'cartoes' && renomes[S.config.meta.cartaoDia]) S.config.meta.cartaoDia = renomes[S.config.meta.cartaoDia];
      if (k === 'categorias') for (const m of S.movs.values()) if (renomes[m.categoria]) { /* saídas avulsas */ m.categoria = renomes[m.categoria]; await DB.put([{ id: m.id, tipo: 'mov', dados: semId(m) }]); }
    }
    S.config[k] = novos;
    await guardar(async () => { await salvarConfig(); if (muda.length) await salvarLancs(muda); }, 'Salvo' + (muda.length ? ' · ' + muda.length + ' lançamentos renomeados' : ''));
  }

  /* ---------- importar / exportar ---------- */
  function exportar() {
    const rows = [{ id: 'config', tipo: 'config', dados: S.config }]
      .concat([...S.lancs.values()].map(l => ({ id: l.id, tipo: 'lanc', dados: semId(l) })))
      .concat([...S.movs.values()].map(m => ({ id: m.id, tipo: 'mov', dados: semId(m) })));
    const blob = new Blob([JSON.stringify({ app: 'minhas-financas', versao: 1, gerado: new Date().toISOString(), registros: rows }, null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'financas-backup-' + hojeISO() + '.json';
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  async function importarArquivo(e) {
    const f = e.target.files[0]; if (!f) return;
    try {
      const j = JSON.parse(await f.text());
      const rows = (j.registros || []).filter(r => r && r.id && ['config', 'lanc', 'mov'].includes(r.tipo) && r.dados && typeof r.dados === 'object');
      if (!rows.length) { toast('Arquivo sem registros válidos.'); return; }
      toast('Importando ' + rows.length + ' registros…', 8000);
      await DB.put(rows);
      aplicar(await DB.loadAll());
      toast('Importado: ' + rows.length + ' registros');
      render();
    } catch (err) { console.error(err); toast('Não importou: ' + (err.message || err), 6000); }
  }

  /* ---------- ações ---------- */
  app.addEventListener('click', async e => {
    const t = e.target.closest('[data-tab],[data-act]'); if (!t) return;
    if (t.dataset.tab && !t.dataset.act) { S.tab = t.dataset.tab; gravLS('fin-tab', S.tab); render(); window.scrollTo(0, 0); return; }
    const a = t.dataset.act, cfg = S.config;
    if (a === 'saldo') dialogoSaldo();
    else if (a === 'mes') dialogoMes(t.dataset.m);
    else if (a === 'fatmes') { S.ui.fatMes = t.dataset.m; render(); }
    else if (a === 'tipo') { S.ui.tipo = t.dataset.t; render(); }
    else if (a === 'editar') editarLanc(t.dataset.id);
    else if (a === 'editarmov') editarMov(t.dataset.id);
    else if (a === 'pagar' || a === 'despagar') { const c = cartaoPor(t.dataset.c); c.pagaAte = a === 'pagar' ? t.dataset.m : addM(t.dataset.m, -1); guardar(salvarConfig, a === 'pagar' ? 'Fatura marcada como paga' : 'Desmarcada'); }
    else if (a === 'recebi') { const p = cfg.pessoas.find(x => x.nome === t.dataset.p); p.devolveuAte = t.dataset.m; guardar(salvarConfig, 'Acerto registrado'); }
    else if (a === 'quitar') {
      const ev = C.proj.atrasados[+t.dataset.i]; if (!ev || !ev.ref) return; const r = ev.ref;
      if (r.tipo === 'conta') cfg.contas.find(x => x.nome === r.nome).pagaAte = r.mes;
      if (r.tipo === 'fatura') cartaoPor(r.nome).pagaAte = r.mes;
      if (r.tipo === 'devolucao') cfg.pessoas.find(x => x.nome === r.nome).devolveuAte = r.mes;
      guardar(salvarConfig, 'Marcado');
    }
    else if (a === 'inclreemb') { S.ui.inclReemb = t.checked; render(); }
    else if (a === 'invnovo') dialogoInv(null);
    else if (a === 'invedit') dialogoInv(invPor(t.dataset.id));
    else if (a === 'invmov') dialogoInvMov(invPor(t.dataset.id), t.dataset.t, null);
    else if (a === 'invh') dialogoInvMov(invPor(t.dataset.id), null, +t.dataset.i);
    else if (a === 'addlinha') { const f = t.closest('form'); f.querySelector('tbody').appendChild(f.querySelector('template').content.cloneNode(true)); }
    else if (a === 'rmlinha') t.closest('tr').remove();
    else if (a === 'exportar') exportar();
    else if (a === 'sair') { await sb.auth.signOut(); location.reload(); }
  });
  app.addEventListener('submit', e => { const f = e.target.closest('form[data-lista]'); if (f) { e.preventDefault(); salvarLista(f); } });

  /* ---------- início, login ---------- */
  function renderInicio() {
    app.innerHTML = '<div class="center"><section class="card login"><h1 style="font-size:26px">Minhas Finanças</h1>' +
      '<p class="muted" style="margin:0">Primeiro acesso. Importe o arquivo <b>importar-planilha.json</b> (está na pasta FINANÇAS do OneDrive) para trazer cartões, compras, contas e receitas da planilha.</p>' +
      '<label class="btn pri" style="text-align:center;cursor:pointer">Importar planilha<input type="file" id="imp0" accept=".json,application/json" hidden></label>' +
      '<button class="btn" id="zero">Começar do zero</button></section></div>';
    document.getElementById('imp0').addEventListener('change', importarArquivo);
    document.getElementById('zero').addEventListener('click', () => { S.config = configPadrao(); guardar(salvarConfig, 'Pronto. Cadastre seus cartões em Ajustes.'); });
  }
  function renderLogin(msg) {
    app.innerHTML = '<div class="center"><section class="card login"><h1 style="font-size:26px">Minhas Finanças</h1>' +
      '<form id="flog" style="display:flex;flex-direction:column;gap:10px"><label class="f">E-mail<input name="email" type="email" autocomplete="username" required></label>' +
      '<label class="f">Senha<input name="senha" type="password" autocomplete="current-password" minlength="6" required></label>' +
      '<button class="btn pri" type="submit">Entrar</button><button class="btn" type="button" id="criar">Criar minha conta</button></form>' +
      '<p class="small muted" id="msg" style="margin:0">' + esc(msg || 'Só você acessa os seus dados.') + '</p></section></div>';
    const f = document.getElementById('flog'), msgEl = document.getElementById('msg');
    f.addEventListener('submit', async e => {
      e.preventDefault(); msgEl.textContent = 'Entrando…';
      const { error } = await sb.auth.signInWithPassword({ email: f.email.value.trim(), password: f.senha.value });
      if (error) msgEl.textContent = error.message === 'Invalid login credentials' ? 'E-mail ou senha errados.' : error.message === 'Email not confirmed' ? 'Confirme o e-mail primeiro (veja sua caixa de entrada).' : error.message;
      else iniciar();
    });
    document.getElementById('criar').addEventListener('click', async () => {
      if (!f.reportValidity()) return; msgEl.textContent = 'Criando…';
      const { data, error } = await sb.auth.signUp({ email: f.email.value.trim(), password: f.senha.value, options: { emailRedirectTo: location.href.split('#')[0] } });
      if (error) msgEl.textContent = error.message;
      else if (data.session) iniciar();
      else msgEl.textContent = 'Conta criada. Abra o e-mail de confirmação, clique no link e volte aqui para entrar.';
    });
  }
  async function iniciar() {
    try {
      if (!LOCAL) {
        const { data } = await sb.auth.getSession();
        if (!data.session) return renderLogin();
        S.user = data.session.user;
      }
      aplicar(await DB.loadAll());
      render();
    } catch (e) {
      console.error(e);
      app.innerHTML = '<div class="center"><section class="card login"><h2>Não carregou</h2><p class="muted">' + esc(e.message || e) + '</p><button class="btn pri" onclick="location.reload()">Tentar de novo</button></section></div>';
    }
  }
  if (!LOCAL) {
    if (!window.supabase) { app.innerHTML = '<div class="center"><p>Sem internet para carregar o app. Tente de novo.</p></div>'; return; }
    sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  }
  window.__fin = { S, calc: () => calc(), faturaCalc };
  iniciar();
})();
