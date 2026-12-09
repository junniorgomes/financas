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
    if (!c.carteira) c.carteira = { valor: 0, data: '2000-01-01', em: '' }; // carteira começa vazia
    if (!c.meses || typeof c.meses !== 'object') c.meses = {}; // fechamentos mensais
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

  /* ---------- bolsos (conta / dinheiro) e tipos de movimento ---------- */
  const kindDe = m => m.kind || 'comum';
  const bolsoDe = m => m.bolso || 'conta';
  const agoraISO = () => new Date().toISOString();
  // conta depois da última conferência? (mesmo dia: só se lançado depois da conferência)
  function depoisDe(m, ref) {
    if (!m.data || !ref) return false;
    if (m.data > ref.data) return true;
    return m.data === ref.data && !!m.criadoEm && !!ref.em && m.criadoEm > ref.em;
  }
  // quanto o movimento muda o bolso (ajuste nunca soma)
  function efeito(m, bolso) {
    const k = kindDe(m), v = +m.valor || 0;
    if (k === 'ajuste' || k === 'caixaimport') return 0;
    if (k === 'transf') return (m.para === bolso ? v : 0) - (m.de === bolso ? v : 0);
    return bolsoDe(m) === bolso ? v : 0;
  }
  const BOLSO_NOME = { conta: 'Conta', dinheiro: 'Dinheiro' };
  function descMov(m) {
    const k = kindDe(m);
    if (k === 'transf') return m.de === 'conta' ? 'Saque (conta → carteira)' : 'Depósito (carteira → conta)';
    if (k === 'emprestimo') return 'Emprestei a ' + m.pessoa;
    if (k === 'devolucao') return m.pessoa + ' devolveu empréstimo';
    if (k === 'repasse') return m.pessoa + ' pagou a parte do cartão (' + mesNome(m.mesCartao) + ')';
    if (k === 'ajuste') return 'Não lançado (' + (bolsoDe(m) === 'dinheiro' ? 'carteira' : 'banco') + ')';
    if (k === 'reposicao') return 'Reposição do caixa de obra';
    if (k === 'caixaimport') return (m.desc || 'Gasto do caixa') + ' (da planilha)';
    return m.desc || m.categoria || (m.valor > 0 ? 'Entrada' : 'Gasto');
  }
  // gasto do dia a dia fora do cartão (só lançamentos novos, com criadoEm: os antigos mantêm a regra antiga)
  const gastoDiaADia = m => kindDe(m) === 'comum' && m.valor < 0 && !!m.criadoEm && !reembolsavel(m.categoria);
  const semAcento = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  function nomesPessoas() {
    const n = S.config.pessoas.map(p => p.nome);
    for (const m of S.movs.values()) if (m.pessoa && ['emprestimo', 'devolucao', 'repasse'].includes(kindDe(m)) && !n.some(x => semAcento(x) === semAcento(m.pessoa))) n.push(m.pessoa);
    return n;
  }
  function normNome(s) {
    s = String(s || '').trim().replace(/\s+/g, ' '); if (!s) return '';
    const ex = nomesPessoas().find(x => semAcento(x) === semAcento(s));
    return ex || s.replace(/(^|\s)\S/g, c => c.toUpperCase());
  }
  function emprestimoAberto(nome) {
    let v = 0;
    for (const m of S.movs.values()) if (m.pessoa && semAcento(m.pessoa) === semAcento(nome)) {
      if (kindDe(m) === 'emprestimo') v += -(+m.valor || 0); else if (kindDe(m) === 'devolucao') v -= +m.valor || 0;
    }
    return r2(v);
  }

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
    for (const m of S.movs.values()) if (gastoDiaADia(m) && m.data) { const pm = m.data.slice(0, 7); lancEuMes[pm] = (lancEuMes[pm] || 0) - m.valor; }
    const C = { fat, deve, lancEuMes, hoje: hojeISO() };
    C.mesHoje = C.hoje.slice(0, 7);
    C.proj = projetar(C);
    C.tot = totais(C);
    return C;
  }

  // "Tudo que é meu": todas as partes usam a mesma régua de datas do banco esperado hoje
  function totais(C) {
    const cfg = S.config, P = C.proj, hoje = C.hoje;
    const ateHoje = P.eventos.filter(e => e.data <= hoje && !e.atrasado);
    const banco = r2(P.saldo0 + ateHoje.reduce((a, e) => a + e.valor, 0));
    let carteira = +cfg.carteira.valor || 0;
    for (const m of S.movs.values()) if (m.data <= hoje && depoisDe(m, cfg.carteira)) carteira += efeito(m, 'dinheiro');
    carteira = r2(carteira);
    const atrFat = new Set(), atrDev = new Set();
    P.atrasados.forEach(e => { if (!e.ref) return; if (e.ref.tipo === 'fatura') atrFat.add(e.ref.nome + '|' + e.ref.mes); if (e.ref.tipo === 'devolucao') atrDev.add(e.ref.nome + '|' + e.ref.mes); });
    const faturaSaiu = (c, m) => !!c && ((c.pagaAte && m <= c.pagaAte) || (dataNoMes(m, c.venc) <= hoje && !atrFat.has(c.nome + '|' + m)));
    // parte de terceiros no cartão: fatura já saiu do banco e a devolução ainda não entrou
    let deveCartao = 0; const porPessoa = {};
    for (const p of cfg.pessoas) {
      const byP = C.deve[p.nome] || {};
      for (const m of Object.keys(byP)) {
        if (p.devolveuAte && m <= p.devolveuAte) continue;
        const dv = dataNoMes(m, p.dia || 5);
        if (dv <= hoje && !atrDev.has(p.nome + '|' + m)) continue; // o banco esperado já conta como recebido
        const v = byP[m].itens.reduce((a, it) => a + (faturaSaiu(cartaoPor(it.l.cartao), m) ? it.valor : 0), 0);
        if (v) { deveCartao += v; porPessoa[p.nome] = (porPessoa[p.nome] || 0) + v; }
      }
    }
    let deveEmp = 0;
    for (const n of nomesPessoas()) { const v = emprestimoAberto(n); if (v > 0) { deveEmp += v; porPessoa[n] = (porPessoa[n] || 0) + v; } }
    const meDevem = r2(deveCartao + deveEmp);
    const investido = r2((cfg.investimentos || []).reduce((a, iv) => a + invResumo(iv).atual, 0));
    const cxE = caixaEstado(); let caixa = cxE ? cxE.saldo : 0; // dinheiro da empresa que está com você (negativo = a empresa te deve)
    if (cxE) for (const l of S.lancs.values()) if (l.caixa) { const c = cartaoPor(l.cartao), f0 = faturaDe(l); for (let i = 0; i < Math.max(1, +l.parcelas || 1); i++) if (!faturaSaiu(c, addM(f0, i))) caixa += +l.valor || 0; }
    caixa = r2(caixa);
    // já comprometido: sua parte das faturas que ainda não saíram do banco
    let comprometido = 0;
    for (const c of cfg.cartoes) for (const [m, f] of Object.entries(C.fat[c.nome] || {})) if (!faturaSaiu(c, m)) comprometido += f.pessoas.Eu || 0;
    return { banco, carteira, meDevem, deveCartao: r2(deveCartao), deveEmp: r2(deveEmp), porPessoa, investido, caixa, temCaixa: !!cxE, comprometido: r2(comprometido), total: r2(banco + carteira + meDevem + investido - caixa), atrFat, faturaSaiu };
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
    for (const mv of S.movs.values()) {
      const v = r2(efeito(mv, 'conta'));
      if (v && depoisDe(mv, cfg.saldo) && mv.data <= fimISO) ev.push({ data: mv.data, valor: v, desc: descMov(mv), tipo: kindDe(mv) === 'comum' ? (v > 0 ? 'extra' : 'saida') : kindDe(mv) });
    }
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
    caixa: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/></svg>',
    investir: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21v-8"/><path d="M12 13c0-4 3-6 7-6 0 4-3 6-7 6z"/><path d="M12 15c0-3-2.5-5-6-5 0 3 2.5 5 6 5z"/><path d="M7 21h10"/></svg>'
  };
  const TABS = [['painel', 'Painel'], ['faturas', 'Faturas'], ['lancar', 'Lançar'], ['pessoas', 'Quem deve'], ['gastos', 'Gastos'], ['investir', 'Investir'], ['caixa', 'Caixa'], ['config', 'Ajustes']];

  /* ---------- render principal ---------- */
  let C = null;
  function render() {
    if (!S.config) return renderInicio();
    C = calc();
    const atual = S.config.saldo, T = C.tot;
    const velho = (new Date(C.hoje) - new Date(atual.data)) / 864e5;
    const parte = (l, v, extra) => '<span class="parte"><span>' + l + '</span> <b class="num">' + fmt0(v) + '</b>' + (extra || '') + '</span>';
    app.innerHTML =
      '<header class="top"><div class="wrap"><div class="tudo"><div class="brand">Minhas Finanças' + (LOCAL ? ' · modo local' : '') + '</div>' +
      '<div class="saldo-sub">Tudo que é meu</div>' +
      '<div class="saldo-top num">' + fmt(T.total) + '</div>' +
      '<div class="partes">' + parte('Banco', T.banco, velho > 3 ? ' <span class="velho">conferido ' + dBR(atual.data) + '</span>' : '') + parte('Carteira', T.carteira) + parte('Me devem', T.meDevem) + parte('Investido', T.investido) +
      (T.temCaixa && Math.abs(T.caixa) >= 0.5 ? (T.caixa > 0 ? parte('Caixa da empresa', -T.caixa) : parte('Empresa me deve', -T.caixa)) : '') + '</div>' +
      (T.comprometido > 0.5 ? '<div class="saldo-sub">Já comprometido em faturas: <b class="num">' + fmt0(T.comprometido) + '</b></div>' : '') +
      '</div><div class="top-btns"><button class="ghost" data-act="saldo">Conferir banco</button><button class="ghost" data-act="carteira">Contar carteira</button></div></div></header>' +
      '<nav class="tabs">' + TABS.map(([k, l]) => '<button data-tab="' + k + '" aria-current="' + (S.tab === k) + '"' + (k === 'lancar' ? ' class="lancar"' : '') + '><span class="ic">' + IC[k] + '</span><span class="lbl">' + l + '</span></button>').join('') + '</nav>' +
      '<main id="main"></main>';
    const main = document.getElementById('main');
    ({ painel: vPainel, faturas: vFaturas, lancar: vLancar, pessoas: vPessoas, gastos: vGastos, investir: vInvestir, caixa: vCaixa, config: vConfig }[S.tab] || vPainel)(main);
  }

  /* ---------- PAINEL ---------- */
  function vPainel(main) {
    const P = C.proj, cfg = S.config;
    let h = '';
    const velho = (new Date(C.hoje) - new Date(cfg.saldo.data)) / 864e5;
    if (velho > 3) h += '<div class="verdict warn"><b>O banco foi conferido em ' + dBRano(cfg.saldo.data) + '.</b><span>A previsão parte dele. Abra o app do banco e toque em <b>Conferir banco</b>: na maioria das vezes é um toque só.</span></div>';

    { const M = mesAnterior(), p0 = primeiroMesComDados();
      if (p0 && p0 <= M && !cfg.meses[M]) { const r = resumoMes(M);
        h += '<div class="verdict warn"><b>' + mesNome(M) + ' acabou.</b><span>Pelos seus lançamentos ' + (r.sobrou >= 0 ? 'sobrou <b class="num">' + fmt0(r.sobrou) + '</b>' : 'faltou <b class="num">' + fmt0(-r.sobrou) + '</b>') + '. Feche o mês para guardar no histórico.</span><div class="btns"><button class="btn sm pri" data-act="fechmes" data-m="' + M + '">Fechar ' + mesNome(M) + '</button></div></div>'; } }
    // resumo em frases simples
    const sup = +cfg.meta.superavit || 0, meta = +cfg.meta.gastoMensal || 0;
    const limite = Math.max(0, meta - P.aSup);
    const mCurto = addM(P.mes0, 3);
    const frases = [];
    if (P.primNeg) frases.push('Atenção: em <b>' + dBRano(P.primNeg) + '</b> a conta fica no vermelho. O pior momento é <b class="num">' + fmt0(P.minG) + '</b> em ' + dBRano(P.diaMinG) + '. Precisa entrar dinheiro antes disso (13º, extras) ou cortar gastos.');
    frases.push('Até <b>' + mesNome(P.mesFim) + '</b> você fecha com <b class="num">' + fmt0(P.saldoFinal) + '</b> no banco' + (P.primNeg ? '' : ', sem ficar no vermelho') + '.');
    frases.push(sup > 0 ? 'Para guardar <b class="num">' + fmt0(sup) + '/mês</b>, gaste no máximo <b class="num">' + fmt0(limite) + '/mês</b> no dia a dia (cartão, Pix e dinheiro somados)' + (limite >= meta ? '. Sua meta atual de ' + fmt0(meta) + ' cabe.' : ', e não os ' + fmt0(meta) + ' de hoje.') : 'Você gasta em média ' + fmt0(meta) + '/mês no dia a dia (meta em Ajustes).');
    limitesDoMes(C.mesHoje).filter(x => x.nivel).slice(0, 3).forEach(x => frases.push(x.nivel === 'over'
      ? '<b>' + esc(x.nome) + '</b> passou do limite: <b class="num">' + fmt0(x.gasto) + '</b> de ' + fmt0(x.limite) + ' (' + Math.round(x.pct) + '%).'
      : '<b>' + esc(x.nome) + '</b> já usou ' + Math.round(x.pct) + '% do limite (' + fmt0(x.gasto) + ' de ' + fmt0(x.limite) + ') e ' + (x.faltam === 1 ? 'falta 1 dia' : 'faltam ' + x.faltam + ' dias') + '. Sobram ' + fmt0(x.falta) + '.'));
    h += '<div class="verdict ' + (P.primNeg ? 'bad' : 'good') + '"><div class="big">' + (P.primNeg ? 'Vai faltar dinheiro' : 'O dinheiro dá') + '</div><ul>' + frases.map(f => '<li>' + f + '</li>').join('') + '</ul></div>';

    // detalhes técnicos (recolhidos)
    const extrasFimAno = [...S.movs.values()].filter(m => kindDe(m) === 'comum' && efeito(m, 'conta') > 0 && depoisDe(m, cfg.saldo) && m.data <= addM(C.mesHoje, 2) + '-31').reduce((a, m) => a + m.valor, 0);
    h += '<section class="card"><details' + (S.ui.detPainel ? ' open' : '') + ' data-det="painel"><summary>Ver detalhes (números do cálculo)</summary><div style="display:flex;flex-direction:column;gap:12px;margin-top:10px">' +
      '<div class="kpis">' +
      kpi('Resultado médio por mês', fmt0(P.resMedio), 'entradas menos saídas previstas', P.resMedio < 0 ? 'neg' : 'pos') +
      kpi('Buraco até ' + mesNome(mCurto), P.curto.v < 0 ? fmt0(-P.curto.v) : 'nenhum', P.curto.v < 0 ? 'precisa entrar até ' + dBRano(P.primNegCurto) + ' (13º, extras)' : 'o caixa aguenta', P.curto.v < 0 ? 'neg' : 'pos') +
      kpi('Para fechar ' + mesNome(P.mesFim) + ' no zero', P.aZero > 0.5 ? '+' + fmt0(P.aZero) + '/mês' : 'já fecha', P.aZero > 0.5 ? 'a mais em todo mês' : 'sem ajuste', P.aZero > 0.5 ? 'neg' : 'pos') +
      kpi('Para guardar ' + fmt0(sup) + '/mês', P.aSup > 0.5 ? '+' + fmt0(P.aSup) + '/mês' : 'já guarda', P.aSup > 0.5 ? 'a mais em todo mês' : 'meta atingida', P.aSup > 0.5 ? 'neg' : 'pos') +
      kpi('Gasto do dia a dia possível', limite > 0 ? fmt0(limite) + '/mês' : 'R$ 0', 'para bater a meta de superávit (hoje ' + fmt0(meta) + ')', limite < meta ? 'neg' : 'pos') +
      '</div>' +
      '<div class="hint">A previsão já inclui <b>' + fmt0(meta) + '/mês</b> de compras do dia a dia' + (cfg.meta.cartaoDia ? ' no ' + esc(cfg.meta.cartaoDia) : '') + ' (o que você lança no mês é descontado). ' +
      (extrasFimAno > 0 ? 'Entradas extras previstas até ' + mesNome(addM(C.mesHoje, 2)) + ': <b class="num">' + fmt(extrasFimAno) + '</b>. ' : 'Nenhuma entrada extra prevista para o fim de ano: lance o 13º, horas extras e Uber previstos em <b>Lançar → Recebi</b> com a data em que devem cair. ') +
      'Meta de superávit e de gasto em <b>Ajustes</b>.</div></div></details></section>';

    // pendências atrasadas
    const atr = P.atrasados;
    if (atr.length) {
      h += '<section class="card"><div class="card-head"><h2>Venceu antes da última conferência</h2><span class="pill warn">' + atr.length + '</span></div>' +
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
    const rec = nomesPessoas().map(n => { const p = cfg.pessoas.find(x => x.nome === n); const d = p ? devePessoa(p) : { agora: 0, futuro: 0 }; return { n, agora: d.agora, futuro: d.futuro, emp: emprestimoAberto(n) }; }).filter(x => x.agora > 0 || x.futuro > 0 || x.emp > 0);
    h += '<section class="card"><h2>A receber de terceiros</h2>' + (rec.length ? '<div class="list">' + rec.map(x => '<div class="item" data-tab="pessoas"><div class="t">' + esc(x.n) + '</div><div class="m">' + (x.agora > 0 ? '<span class="pill warn">cartão agora ' + fmt(x.agora) + '</span>' : '') + (x.emp > 0 ? '<span class="pill warn">empréstimo ' + fmt(x.emp) + '</span>' : '') + (x.futuro > 0 ? ' próximos meses ' + fmt0(x.futuro) : '') + '</div><div class="v">' + fmt(x.agora + x.futuro + x.emp) + '</div></div>').join('') + '</div>' : '<p class="empty">Ninguém deve nada.</p>') + '</section></div>';
    main.innerHTML = h;
    const dp = main.querySelector('details[data-det="painel"]'); if (dp) dp.addEventListener('toggle', () => { S.ui.detPainel = dp.open; });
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
    const cfg = S.config, nomes = nomesPessoas();
    if (!nomes.length) { main.innerHTML = '<section class="card"><p class="empty">Ninguém deve nada. Pessoas que usam seus cartões ficam em Ajustes; empréstimos entram pelo Lançar → Gastei → Empréstimo.</p></section>'; return; }
    let h = '<div class="grid2">';
    for (const n of nomes) {
      const p = cfg.pessoas.find(x => x.nome === n);
      const d = p ? devePessoa(p) : { agora: 0, futuro: 0, meses: [] };
      const emp = emprestimoAberto(n);
      const movsP = [...S.movs.values()].filter(m => m.pessoa && semAcento(m.pessoa) === semAcento(n) && ['emprestimo', 'devolucao'].includes(kindDe(m))).sort((a, b) => a.data < b.data ? 1 : -1);
      if (!p && !movsP.length) continue;
      const tot = d.agora + emp;
      h += '<section class="card"><div class="card-head"><h2>' + esc(n) + '</h2>' + (tot > 0 ? '<span class="pill warn">deve agora ' + fmt(tot) + '</span>' : '<span class="pill good">em dia</span>') + '</div>';
      if (p) {
        h += '<h3>Cartão</h3><div class="small muted">Devolve dia ' + (p.dia || 5) + ' de cada mês · acertou até ' + mesNome(p.devolveuAte) + '</div>';
        h += d.meses.length ? '<div class="list">' + d.meses.slice(0, 14).map(x => '<details class="item" style="display:block;cursor:default"><summary style="display:flex;justify-content:space-between;gap:8px"><span>Fatura ' + mesNome(x.m) + (x.venc <= C.hoje ? ' <span class="pill warn">a receber</span>' : '') + '</span><span class="num">' + fmt(x.v) + '</span></summary><div class="list">' +
          x.itens.map(it => itemLanc(it.l, '', it)).join('') + '</div></details>').join('') + '</div>' : '<p class="empty" style="padding:8px">Nada em aberto no cartão.</p>';
      }
      if (movsP.length) {
        h += '<h3>Empréstimos</h3><div class="small muted">Em aberto: <b class="num">' + fmt(emp) + '</b></div><div class="list">' + movsP.slice(0, 12).map(itemMov).join('') + '</div>';
      }
      h += '<div class="btns">' + (tot > 0 || d.futuro > 0 ? '<button class="btn sm pri" data-act="recebi" data-p="' + esc(n) + '">Recebi</button>' : '') +
        (p && p.devolveuAte ? '<button class="btn sm" data-act="desfazer" data-p="' + esc(n) + '">Desfazer último acerto do cartão</button>' : '') + '</div></section>';
    }
    main.innerHTML = h + '</div>';
  }
  // meses de cartão em aberto cuja fatura já saiu do banco (os que dá para marcar como recebidos)
  function mesesRecebiveis(p) {
    const T = C.tot;
    return devePessoa(p).meses.filter(x => x.itens.every(it => T.faturaSaiu(cartaoPor(it.l.cartao), x.m)));
  }
  function dialogoRecebi(nome, pre) {
    pre = pre || {};
    const p = S.config.pessoas.find(x => x.nome === nome);
    const meses = p ? mesesRecebiveis(p) : [];
    const futuros = p ? devePessoa(p).meses.length - meses.length : 0;
    const emp = emprestimoAberto(nome);
    let bolso = pre.bolso || 'conta';
    const d = dialogo('<div class="card-head"><h2>Recebi de ' + esc(nome) + '</h2><button class="btn sm" data-x>Fechar</button></div><form autocomplete="off"><div style="display:flex;flex-direction:column;gap:12px">' +
      (meses.length ? '<div class="f"><span class="small" style="font-weight:600;color:var(--ink-2)">Parte no cartão (marque o que recebeu, do mais antigo)</span>' + meses.map((x, i) => '<label class="small" style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="m" value="' + x.m + '" data-i="' + i + '" style="width:auto"' + (i === 0 ? ' checked' : '') + '> Fatura ' + mesNome(x.m) + ' · <b class="num">' + fmt(x.v) + '</b></label>').join('') + '</div>' : '') +
      (futuros > 0 ? '<p class="small muted" style="margin:0">' + futuros + ' fatura(s) do cartão ainda não venceram: dá para marcar quando vencerem.</p>' : '') +
      (emp > 0 ? '<label class="f">Empréstimo (em aberto ' + fmt(emp) + ') · quanto recebeu agora<input name="emp" class="valor-in" inputmode="decimal" value="' + esc(String(pre.valor && !meses.length ? Math.min(pre.valor, emp) : emp).replace('.', ',')) + '"></label>' : '') +
      (!meses.length && !(emp > 0) ? '<p class="empty">' + esc(nome) + ' não tem nada vencido para receber agora.</p>' : '') +
      '<div class="f"><span class="small" style="font-weight:600;color:var(--ink-2)">Entrou em</span><div class="chips" data-g="bolso">' + ['conta', 'dinheiro'].map(b => '<button type="button" class="chip" data-v="' + b + '" aria-pressed="' + (b === bolso) + '">' + BOLSO_NOME[b] + '</button>').join('') + '</div></div>' +
      '<label class="f">Data<input name="data" type="date" value="' + hojeISO() + '"></label>' +
      '<div class="hint" data-tot>—</div><button class="btn pri" type="submit">Registrar</button></div></form>');
    d.querySelector('[data-x]').onclick = () => d.close();
    const form = d.querySelector('form');
    const marcados = () => { const out = []; for (const cb of form.querySelectorAll('input[name=m]')) { if (!cb.checked) break; out.push(meses[+cb.dataset.i]); } return out; };
    const resumo = () => { const mm = marcados(), ve = form.elements.emp ? r2(parseValor(form.elements.emp.value) || 0) : 0; form.querySelector('[data-tot]').innerHTML = 'Total recebido: <b class="num">' + fmt(mm.reduce((a, x) => a + x.v, 0) + ve) + '</b> na ' + (bolso === 'conta' ? 'conta' : 'carteira'); };
    form.querySelectorAll('input[name=m]').forEach(cb => cb.addEventListener('change', () => { // marcar segue a ordem: do mais antigo
      const i = +cb.dataset.i; form.querySelectorAll('input[name=m]').forEach(o => { if (cb.checked && +o.dataset.i < i) o.checked = true; if (!cb.checked && +o.dataset.i > i) o.checked = false; }); resumo();
    }));
    form.addEventListener('input', resumo);
    form.querySelector('[data-g="bolso"]').addEventListener('click', e => { const b = e.target.closest('.chip'); if (!b) return; bolso = b.dataset.v; form.querySelectorAll('[data-g="bolso"] .chip').forEach(x => x.setAttribute('aria-pressed', String(x === b))); resumo(); });
    resumo();
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const mm = marcados(), ve = form.elements.emp ? r2(parseValor(form.elements.emp.value) || 0) : 0, data = form.elements.data.value || hojeISO();
      if (!mm.length && !(ve > 0)) { toast('Marque uma fatura ou digite o valor do empréstimo.'); return; }
      if (ve > emp + 0.005) { toast('O empréstimo em aberto é ' + fmt(emp) + '.'); return; }
      const novos = mm.map(x => ({ id: novoId('m'), kind: 'repasse', bolso, pessoa: nome, mesCartao: x.m, valor: r2(x.v), data, criadoEm: agoraISO() }));
      if (ve > 0) novos.push({ id: novoId('m'), kind: 'devolucao', bolso, pessoa: nome, valor: ve, data, criadoEm: agoraISO() });
      const ok = await guardar(async () => {
        await DB.put(novos.map(m => ({ id: m.id, tipo: 'mov', dados: semId(m) })));
        novos.forEach(m => S.movs.set(m.id, m));
        if (mm.length) { p.devolveuAte = mm[mm.length - 1].m; await salvarConfig(); }
      }, 'Recebido de ' + nome);
      if (ok) d.close();
    });
  }
  // desfaz o último acerto do cartão; se ele veio com um repasse, apaga o repasse junto
  async function desfazerAcerto(nome) {
    const p = S.config.pessoas.find(x => x.nome === nome); if (!p || !p.devolveuAte) return;
    const rep = [...S.movs.values()].find(m => kindDe(m) === 'repasse' && m.pessoa === nome && m.mesCartao === p.devolveuAte);
    await guardar(async () => {
      if (rep) { await DB.del([rep.id]); S.movs.delete(rep.id); }
      p.devolveuAte = addM(p.devolveuAte, -1); await salvarConfig();
    }, 'Acerto desfeito' + (rep ? ' (e o recebimento apagado)' : ''));
  }

  /* ---------- GASTOS ---------- */
  /* ---------- limites por categoria ---------- */
  // gasto seu por categoria no mês (mesma regra da aba Gastos: cartão pelo total no mês da compra + Pix/dinheiro; sem terceiros nem reembolsáveis)
  function gastoPorCat(mes) {
    const o = {};
    for (const l of S.lancs.values()) if ((l.pessoa || 'Eu') === 'Eu' && (l.data || '').slice(0, 7) === mes && !reembolsavel(l.categoria)) { const c = l.categoria || '(sem categoria)'; o[c] = (o[c] || 0) + (+l.valor || 0) * Math.max(1, +l.parcelas || 1); }
    for (const m of S.movs.values()) if (kindDe(m) === 'comum' && m.valor < 0 && (m.data || '').slice(0, 7) === mes && !reembolsavel(m.categoria)) { const c = m.categoria || 'OUTROS'; o[c] = (o[c] || 0) - m.valor; }
    return o;
  }
  function limitesDoMes(mes) {
    const g = gastoPorCat(mes), hoje = hojeISO(), dm = diasNoMes(mes);
    const faltam = mes === hoje.slice(0, 7) ? dm - +hoje.slice(8) : mes > hoje.slice(0, 7) ? dm : 0;
    return S.config.categorias.filter(c => +c.limite > 0 && !c.reembolsavel).map(c => {
      const gasto = r2(g[c.nome] || 0), pct = gasto / c.limite * 100;
      return { nome: c.nome, limite: +c.limite, gasto, pct, falta: r2(c.limite - gasto), faltam, nivel: pct > 100 ? 'over' : pct >= 80 ? 'warn' : '' };
    }).sort((a, b) => b.pct - a.pct);
  }
  function cardLimites() {
    const L = limitesDoMes(C.mesHoje), meta = +S.config.meta.gastoMensal || 0;
    if (!L.length) return '<section class="card"><div class="card-head"><h2>Limites por categoria</h2><button class="btn sm pri" data-act="sugerirlim">Sugerir limites</button></div><p class="small muted" style="margin:0">Dê um teto para cada categoria (ex.: Delivery R$ 200) e acompanhe aqui durante o mês. O app sugere pela sua média dos últimos 3 meses.</p></section>';
    const soma = L.reduce((a, x) => a + x.limite, 0), gastoLim = L.reduce((a, x) => a + x.gasto, 0);
    return '<section class="card"><div class="card-head"><h2>Limites de ' + mesNome(C.mesHoje) + '</h2><button class="btn sm" data-act="sugerirlim">Ajustar limites</button></div>' +
      '<p class="small muted" style="margin:0">Faltam ' + L[0].faltam + ' dias no mês. Usado ' + fmt0(gastoLim) + ' de ' + fmt0(soma) + ' nas categorias com limite.' +
      (meta ? ' Soma dos limites ' + fmt0(soma) + (soma > meta ? ' <b class="neg">passa</b>' : ' cabe na') + ' meta do dia a dia (' + fmt0(meta) + ').' : '') + '</p>' +
      '<div style="display:flex;flex-direction:column;gap:10px">' + L.map(x => '<div style="display:flex;flex-direction:column;gap:4px"><div class="small" style="display:flex;justify-content:space-between;gap:8px"><b>' + esc(x.nome) + '</b><span class="num ' + (x.nivel === 'over' ? 'neg' : '') + '">' + Math.round(x.pct) + '%</span></div>' +
        '<div class="bar ' + x.nivel + '"><i style="width:' + Math.min(100, x.pct).toFixed(1) + '%"></i></div>' +
        '<div class="small muted num">' + fmt0(x.gasto) + ' de ' + fmt0(x.limite) + (x.falta >= 0 ? ' · sobra ' + fmt0(x.falta) : ' · <span class="neg">passou ' + fmt0(-x.falta) + '</span>') + '</div></div>').join('') + '</div></section>';
  }
  function dialogoLimites() {
    const meses = [1, 2, 3].map(k => addM(C.mesHoje, -k)), G = meses.map(gastoPorCat);
    const cats = S.config.categorias.filter(c => !c.reembolsavel).map(c => {
      const media = G.reduce((a, g) => a + (g[c.nome] || 0), 0) / 3;
      return { c, media, sug: media > 0 ? Math.ceil(media / 10) * 10 : 0 };
    }).filter(x => x.media > 0 || +x.c.limite > 0).sort((a, b) => b.media - a.media);
    const d = dialogo('<div class="card-head"><h2>Limites por categoria</h2><button class="btn sm" data-x>Fechar</button></div>' +
      '<p class="small muted" style="margin:0">Sugestão = sua média de ' + mesNome(meses[2]) + ' a ' + mesNome(meses[0]) + '. Para guardar mais, baixe os limites das categorias que dá para cortar. Vazio ou 0 = sem limite.</p>' +
      '<form autocomplete="off"><div class="tbl-wrap"><table><thead><tr><th>Categoria</th><th class="r">Média</th><th>Limite/mês</th></tr></thead><tbody>' +
      cats.map(x => '<tr><td>' + esc(x.c.nome) + '</td><td class="r num muted">' + fmt0(x.media) + '</td><td><input data-cat="' + esc(x.c.nome) + '" inputmode="decimal" style="min-width:90px" value="' + esc(String(+x.c.limite > 0 ? x.c.limite : x.sug).replace('.', ',')) + '"></td></tr>').join('') +
      '</tbody></table></div><p class="small" data-soma style="margin:8px 0"></p><div class="btns"><button class="btn pri" type="submit" style="flex:1">Salvar limites</button></div></form>');
    d.querySelector('[data-x]').onclick = () => d.close();
    const f = d.querySelector('form'), meta = +S.config.meta.gastoMensal || 0;
    const soma = () => { const t = [...f.querySelectorAll('[data-cat]')].reduce((a, el) => a + (parseValor(el.value) || 0), 0); f.querySelector('[data-soma]').innerHTML = 'Soma dos limites: <b class="num">' + fmt0(t) + '</b>' + (meta ? (t > meta ? ' · <span class="neg">passa da meta do dia a dia (' + fmt0(meta) + ')</span>' : ' · cabe na meta do dia a dia (' + fmt0(meta) + ')') : ''); };
    f.addEventListener('input', soma); soma();
    f.addEventListener('submit', async e => {
      e.preventDefault();
      f.querySelectorAll('[data-cat]').forEach(el => { const c = S.config.categorias.find(x => x.nome === el.dataset.cat); if (c) c.limite = r2(Math.max(0, parseValor(el.value) || 0)); });
      if (await guardar(salvarConfig, 'Limites salvos')) d.close();
    });
  }

  /* ---------- fechamento do mês ---------- */
  function resumoMes(M) {
    const cfg = S.config, n = diasNoMes(M);
    const fixas = (cfg.receitas || []).reduce((a, r) => a + (+r.valor || 0), 0);
    let semanais = 0;
    for (let d = 1; d <= n; d++) { const wd = diaSem(M + '-' + pad(d)); for (const w of cfg.semanais || []) if (+w.diaSemana === wd) semanais += +w.valor || 0; }
    let extras = 0, naoLanc = 0;
    for (const m of S.movs.values()) {
      if ((m.data || '').slice(0, 7) !== M) continue;
      const k = kindDe(m);
      if (k === 'comum' && m.valor > 0 && !reembolsavel(m.categoria) && !/reembolso/i.test(m.desc || '')) extras += +m.valor;
      if (k === 'ajuste' && m.valor < 0) naoLanc -= m.valor;
    }
    const contasL = (cfg.contas || []).filter(c => !c.ultima || M <= c.ultima);
    const contas = contasL.reduce((a, c) => a + (+c.valor || 0), 0);
    const porCat = gastoPorCat(M); Object.keys(porCat).forEach(k => { porCat[k] = r2(porCat[k]); });
    const gastos = Object.values(porCat).reduce((a, v) => a + v, 0);
    let guardado = 0;
    for (const iv of cfg.investimentos || []) for (const h of iv.hist || []) if ((h.data || '').slice(0, 7) === M) guardado += h.tipo === 'aporte' ? +h.valor : h.tipo === 'resgate' ? -h.valor : 0;
    const limites = {}; cfg.categorias.forEach(c => { if (+c.limite > 0 && !c.reembolsavel) limites[c.nome] = +c.limite; });
    const entrou = r2(fixas + semanais + extras), saiu = r2(contas + gastos + naoLanc);
    return { mes: M, fixas: r2(fixas), semanais: r2(semanais), extras: r2(extras), entrou, contas: r2(contas), gastos: r2(gastos), naoLanc: r2(naoLanc), saiu, sobrou: r2(entrou - saiu), guardado: r2(guardado), porCat, limites };
  }
  // primeiro mês que dá para fechar: o dos dados mais antigos, mas no máximo 6 meses antes do último (meses antigos só têm parcelas velhas)
  function primeiroMesComDados() {
    let p = null;
    for (const l of S.lancs.values()) if (l.data && (!p || l.data < p)) p = l.data;
    for (const m of S.movs.values()) if (m.data && (!p || m.data < p)) p = m.data;
    if (!p) return null;
    const lim = addM(mesAnterior(), -6); return p.slice(0, 7) < lim ? lim : p.slice(0, 7);
  }
  const mesAnterior = () => addM(hojeISO().slice(0, 7), -1);
  function mudouDesde(f) { const r = resumoMes(f.mes); return r2(r.sobrou - f.sobrou); }
  function fecharMes(M, aoVivo) {
    const r = resumoMes(M); r.em = agoraISO(); r.aprox = !aoVivo;
    if (aoVivo && C && C.tot) r.tudo = C.tot.total;
    else if (S.config.meses[M] && S.config.meses[M].tudo != null) r.tudo = S.config.meses[M].tudo; // refazer mantém o retrato do dia
    S.config.meses[M] = r; return r;
  }
  function dialogoFechamento(M) {
    const f = S.config.meses[M], r = resumoMes(M), aoVivo = M === mesAnterior();
    const v = f || r, dif = f ? r2(r.sobrou - f.sobrou) : 0;
    const linha = (t, val, cls, sub) => '<div class="item" style="cursor:default"><div class="t">' + t + '</div><div class="m">' + (sub || '') + '</div><div class="v ' + (cls || '') + '">' + fmt(val) + '</div></div>';
    const cats = Object.entries(v.porCat || {}).sort((a, b) => b[1] - a[1]).slice(0, 6);
    const d = dialogo('<div class="card-head"><h2>' + (f ? 'Mês fechado: ' : 'Fechar ') + mesNome(M) + '</h2><button class="btn sm" data-x>Fechar</button></div>' +
      '<div class="verdict ' + (v.sobrou >= 0 ? 'good' : 'bad') + '"><div class="big">' + (v.sobrou >= 0 ? 'Sobrou ' + fmt(v.sobrou) : 'Faltou ' + fmt(-v.sobrou)) + '</div><span>Entrou ' + fmt0(v.entrou) + ', saiu ' + fmt0(v.saiu) + '.' + (v.guardado ? ' Guardou ' + fmt0(v.guardado) + ' em investimentos.' : '') + (v.tudo != null ? ' "Tudo que é meu" no fechamento: ' + fmt0(v.tudo) + '.' : '') + '</span></div>' +
      (f && Math.abs(dif) >= 0.5 ? '<div class="verdict warn"><span>Mudou <b class="num">' + fmt(dif) + '</b> desde o fechamento (lançamentos alterados depois). Toque em <b>Refazer fechamento</b> para atualizar.</span></div>' : '') +
      ((f ? f.aprox : !aoVivo) ? '<p class="small muted" style="margin:0">Mês fechado depois: usa o salário e as contas cadastrados hoje, então as entradas e as contas fixas são aproximadas.</p>' : '') +
      '<div class="list">' + linha('Salário e receitas fixas', v.fixas, 'pos') + (v.semanais ? linha('Receitas semanais (média)', v.semanais, 'pos') : '') + (v.extras ? linha('Entradas extras lançadas', v.extras, 'pos') : '') +
      linha('Contas fixas', -v.contas, 'neg') + linha('Gastos do dia a dia', -v.gastos, 'neg', 'cartão pelo total + Pix + dinheiro') + (v.naoLanc ? linha('Não lançado', -v.naoLanc, 'neg', 'visto nas conferências') : '') + '</div>' +
      (cats.length ? '<details><summary class="small">Gasto por categoria</summary><div class="list">' + cats.map(([c, g]) => { const lim = (v.limites || {})[c]; return linha(esc(c), -g, lim && g > lim ? 'neg' : '', lim ? 'limite ' + fmt0(lim) + (g > lim ? ' · passou ' + fmt0(g - lim) : ' · dentro') : ''); }).join('') + '</div></details>' : '') +
      '<div class="btns">' + (f ? '<button class="btn pri" data-refazer>Refazer fechamento</button><button class="btn bad" data-del>Apagar</button>' : '<button class="btn pri" data-ok style="flex:1">Fechar ' + mesNome(M) + '</button>') + '</div>');
    d.querySelector('[data-x]').onclick = () => d.close();
    const ok = d.querySelector('[data-ok]'), rf = d.querySelector('[data-refazer]'), del = d.querySelector('[data-del]');
    if (ok) ok.onclick = async () => { fecharMes(M, aoVivo); if (await guardar(salvarConfig, mesNome(M) + ' fechado')) d.close(); };
    if (rf) rf.onclick = async () => { fecharMes(M, false); S.config.meses[M].aprox = f.aprox; if (await guardar(salvarConfig, 'Fechamento refeito')) d.close(); };
    if (del) botaoApagar(del, async () => { delete S.config.meses[M]; if (await guardar(salvarConfig, 'Fechamento apagado')) d.close(); });
  }
  async function fecharAnteriores() {
    const p = primeiroMesComDados(), ult = mesAnterior(); if (!p) return;
    let n = 0;
    for (let M = p; M < ult; M = addM(M, 1)) if (!S.config.meses[M]) { fecharMes(M, false); n++; }
    if (!n) { toast('Os meses anteriores já estão fechados.'); return; }
    await guardar(salvarConfig, n + (n === 1 ? ' mês fechado' : ' meses fechados') + ' (aproximados)');
  }
  function cardHistorico() {
    const ms = Object.values(S.config.meses).sort((a, b) => a.mes < b.mes ? 1 : -1);
    const p = primeiroMesComDados(), ult = mesAnterior();
    let faltam = 0; if (p) for (let M = p; M < ult; M = addM(M, 1)) if (!S.config.meses[M]) faltam++;
    const pendUlt = p && p <= ult && !S.config.meses[ult];
    let h = '<section class="card"><div class="card-head"><h2>Histórico mês a mês</h2>' + (faltam ? '<button class="btn sm" data-act="fechant">Fechar meses anteriores (' + faltam + ')</button>' : '') + '</div>';
    if (pendUlt) h += '<div class="btns"><button class="btn sm pri" data-act="fechmes" data-m="' + ult + '">Fechar ' + mesNome(ult) + '</button></div>';
    if (!ms.length) return h + '<p class="small muted" style="margin:0">Quando um mês acaba, feche-o para guardar quanto entrou, saiu e sobrou. Assim dá para ver se você está guardando mais com o tempo.</p></section>';
    const med = k => { const a = ms.slice(0, k); return a.length ? a.reduce((x, f) => x + f.sobrou, 0) / a.length : 0; };
    const mx = Math.max(1, ...ms.map(f => Math.abs(f.sobrou)));
    h += '<div class="kpis">' + kpi('Média dos últimos 3', fmt0(med(3)) + '/mês', Math.min(3, ms.length) + ' mês(es) fechado(s)', med(3) < 0 ? 'neg' : 'pos') + (ms.length > 3 ? kpi('Média dos últimos 6', fmt0(med(6)) + '/mês', '', med(6) < 0 ? 'neg' : 'pos') : '') + '</div>';
    h += '<div class="list">' + ms.map(f => { const dif = mudouDesde(f); return '<div class="item" data-act="fechmes" data-m="' + f.mes + '"><div class="t">' + mesNome(f.mes) + (f.aprox ? ' <span class="pill">aprox.</span>' : '') + (Math.abs(dif) >= 0.5 ? ' <span class="pill warn">mudou ' + fmt0(dif) + '</span>' : '') + '</div>' +
      '<div class="m">entrou ' + fmt0(f.entrou) + ' · saiu ' + fmt0(f.saiu) + (f.guardado ? ' · guardou ' + fmt0(f.guardado) : '') + (f.tudo != null ? ' · tudo ' + fmt0(f.tudo) : '') + '<div class="bar ' + (f.sobrou < 0 ? 'over' : '') + '" style="margin-top:4px"><i style="width:' + (Math.abs(f.sobrou) / mx * 100).toFixed(1) + '%"></i></div></div>' +
      '<div class="v ' + (f.sobrou < 0 ? 'neg' : 'pos') + '">' + fmt(f.sobrou) + '</div></div>'; }).join('') + '</div></section>';
    return h;
  }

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
    const soCartao = !!S.ui.soCartao;
    if (!soCartao) for (const mv of S.movs.values()) if (kindDe(mv) === 'comum' && mv.valor < 0 && mv.data && (inclR || !reembolsavel(mv.categoria))) add(mv.categoria || 'OUTROS', mv.data.slice(0, 7), -mv.valor);
    const naoLanc = [...S.movs.values()].filter(m => kindDe(m) === 'ajuste' && m.valor < 0 && (m.data || '').slice(0, 7) === C.mesHoje).reduce((a, m) => a - m.valor, 0);
    const totMes = m => Object.values(tab).reduce((a, g) => a + Object.values(g).reduce((b, c) => b + (c[m] || 0), 0), 0);
    const media = o => base.reduce((a, m) => a + (o[m] || 0), 0) / base.length;
    const grupos = Object.keys(tab).map(g => { const soma = {}; Object.values(tab[g]).forEach(c => meses.forEach(m => soma[m] = (soma[m] || 0) + (c[m] || 0))); return { g, soma, media: media(soma), cats: tab[g] }; }).sort((a, b) => b.media - a.media);
    const mediaTot = base.reduce((a, m) => a + totMes(m), 0) / base.length;
    const meta = +S.config.meta.gastoMensal || 0;
    let h = '<section class="card"><div class="card-head"><h2>Seus gastos</h2><label class="small"><input type="checkbox" data-act="inclreemb" ' + (inclR ? 'checked' : '') + ' style="width:auto"> incluir caixa de obra</label></div>' +
      '<div class="chips">' + [[false, 'Tudo (cartão, Pix e dinheiro)'], [true, 'Só cartão']].map(([v, l]) => '<button class="chip" data-act="socartao" data-v="' + v + '" aria-pressed="' + (soCartao === v) + '">' + l + '</button>').join('') + '</div>' +
      '<p class="small muted" style="margin:0">Só gastos seus (sem os de terceiros, empréstimos, saques e depósitos), pelo mês da compra. Parcelado entra pelo valor total.</p>' +
      '<div class="kpis">' + kpi('Média ' + mesNome(base[0]) + ' a ' + mesNome(base[2]), fmt0(mediaTot) + '/mês', meta ? 'meta do dia a dia: ' + fmt0(meta) : '', mediaTot > meta ? 'neg' : 'pos') +
      kpi(mesNome(C.mesHoje) + ' até agora', fmt0(totMes(C.mesHoje)), 'dia ' + (+C.hoje.slice(8)) + ' de ' + diasNoMes(C.mesHoje)) +
      (naoLanc > 0.5 ? kpi('Não lançado em ' + mesNome(C.mesHoje), fmt0(naoLanc), 'saiu sem lançar (visto nas conferências)', 'neg') : '') + '</div></section>';
    h += cardLimites();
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
    h += cardHistorico();
    main.innerHTML = h;
  }

  /* ---------- LANÇAR ---------- */
  function vLancar(main) {
    let h = '<section class="card"><form id="fl" autocomplete="off">' + formNovo(null) +
      '<div class="btns" style="margin-top:12px"><button class="btn pri" type="submit" style="flex:1">Lançar</button></div></form></section>';
    const q = S.ui.busca || '';
    h += '<section class="card"><div class="card-head"><h2>Lançamentos</h2><span class="small muted">' + S.lancs.size + ' no cartão · ' + S.movs.size + ' fora do cartão</span></div>' +
      '<input id="busca" type="search" placeholder="Buscar loja, categoria, pessoa, valor…" value="' + esc(q) + '">' + '<div class="list" id="listaL"></div></section>';
    main.innerHTML = h;
    ligarNovo(document.getElementById('fl'), null);
    const b = document.getElementById('busca');
    b.addEventListener('input', () => { S.ui.busca = b.value; preencherLista(); });
    preencherLista();
  }
  function itemMov(m) {
    const k = kindDe(m), hoje = hojeISO();
    const onde = k === 'transf' ? '' : (bolsoDe(m) === 'dinheiro' ? 'dinheiro' : 'conta');
    const cls = k === 'transf' || k === 'ajuste' ? '' : (m.valor > 0 ? 'pos' : 'neg');
    return '<div class="item" data-act="editarmov" data-id="' + esc(m.id) + '"><div class="t">' + esc(descMov(m)) + '</div><div class="m">' + [dBRano(m.data), onde, k === 'comum' ? m.categoria : ''].filter(Boolean).map(esc).join(' · ') +
      (m.data > hoje ? ' <span class="pill acc">prevista</span>' : '') + (k === 'ajuste' ? ' <span class="pill warn">conferência</span>' : '') + '</div><div class="v ' + cls + '">' + fmt(m.valor) + '</div></div>';
  }
  function preencherLista() {
    const el = document.getElementById('listaL'); if (!el) return;
    const q = (S.ui.busca || '').toLowerCase().trim();
    let todos = [...S.lancs.values()].map(l => ({ k: 'l', o: l, d: l.data || '' })).concat([...S.movs.values()].map(m => ({ k: 'm', o: m, d: m.data || '' })));
    if (q) todos = todos.filter(x => [x.o.loja, x.o.desc, x.o.categoria, x.o.pessoa, x.o.cartao, x.k === 'm' ? descMov(x.o) : '', String(x.o.valor).replace('.', ','), dBRano(x.o.data)].join(' ').toLowerCase().includes(q));
    todos.sort((a, b) => a.d < b.d ? 1 : a.d > b.d ? -1 : 0);
    const mostrar = todos.slice(0, q ? 200 : 60);
    el.innerHTML = mostrar.length ? mostrar.map(x => x.k === 'l' ? itemLanc(x.o) : itemMov(x.o)).join('') + (todos.length > mostrar.length ? '<p class="small muted">Mostrando ' + mostrar.length + ' de ' + todos.length + '. Use a busca.</p>' : '') : '<p class="empty">Nada encontrado.</p>';
  }

  /* ---------- formulário único: Gastei / Recebi / Mover ---------- */
  function estadoDe(o) {
    if (!o) {
      const ult = lerLS('fin-ultcomo');
      const como = ult && (cartaoPor(ult) || BOLSO_NOME[ult]) ? ult : (S.config.meta.cartaoDia || (S.config.cartoes[0] || {}).nome || 'conta');
      return { modo: S.ui.modo || 'gastei', como, quem: 'Eu', mover: 'saque' };
    }
    const k = kindDe(o);
    if (k === 'transf') return { modo: 'mover', como: 'conta', quem: 'Eu', mover: o.de === 'conta' ? 'saque' : 'deposito' };
    if (k === 'emprestimo') return { modo: 'gastei', como: bolsoDe(o), quem: 'Empréstimo', mover: 'saque' };
    return { modo: o.valor > 0 ? 'recebi' : 'gastei', como: bolsoDe(o), quem: 'Eu', mover: 'saque' };
  }
  function formNovo(o) {
    const st = estadoDe(o), cfg = S.config, hoje = hojeISO();
    const v = o && o.valor != null ? String(Math.abs(o.valor)).replace('.', ',') : '';
    const chip = (g, val, label, on, extra) => '<button type="button" class="chip" data-g="' + g + '" data-v="' + esc(val) + '" aria-pressed="' + on + '"' + (extra || '') + '>' + esc(label) + '</button>';
    const lbl = t => '<span class="small" style="font-weight:600;color:var(--ink-2)">' + t + '</span>';
    const comoOpts = (o ? [] : cfg.cartoes.map(c => [c.nome, c.nome, 'cartao'])).concat([['conta', 'Conta (Pix)', 'bolso'], ['dinheiro', 'Dinheiro', 'bolso']]);
    const descs = [...new Set([...S.movs.values()].filter(m => kindDe(m) === 'comum' && m.desc).map(m => m.desc).concat(['Uber', '13º salário (1ª parcela)', '13º salário (2ª parcela)', 'Reembolso caixa de obra', 'Alimentação']))];
    let h = '<input type="hidden" name="modo" value="' + st.modo + '"><input type="hidden" name="como" value="' + esc(st.como) + '"><input type="hidden" name="quem" value="' + esc(st.quem) + '"><input type="hidden" name="mover" value="' + st.mover + '">' +
      '<div class="seg" role="group">' + [['gastei', 'Gastei'], ['recebi', 'Recebi'], ['mover', 'Mover']].map(([k, l]) => '<button type="button" data-g="modo" data-v="' + k + '" aria-pressed="' + (st.modo === k) + '">' + l + '</button>').join('') + '</div>' +
      '<div style="display:flex;flex-direction:column;gap:12px;margin-top:12px">' +
      '<label class="f">Valor<input name="valor" class="valor-in" inputmode="decimal" placeholder="0,00" value="' + esc(v) + '" required></label>' +
      '<div class="f" data-s="mover">' + lbl('O que foi?') + '<div class="chips">' + chip('mover', 'saque', 'Saque (conta → carteira)', st.mover !== 'deposito') + chip('mover', 'deposito', 'Depósito (carteira → conta)', st.mover === 'deposito') + '</div></div>' +
      '<div class="f" data-s="como">' + lbl('Como?') + '<div class="chips">' + comoOpts.map(([val, l, t]) => chip('como', val, l, val === st.como, ' data-t="' + t + '"')).join('') + '</div></div>' +
      '<div class="f" data-s="quem-cartao">' + lbl('Quem usou') + '<div class="chips">' + ['Eu'].concat(cfg.pessoas.map(p => p.nome)).map(p => chip('quem', p, p, p === st.quem)).join('') + '</div></div>' +
      '<div class="f" data-s="quem-conta">' + lbl('Para quem?') + '<div class="chips">' + chip('quem', 'Eu', 'Eu', st.quem === 'Eu') + chip('quem', 'Empréstimo', 'Empréstimo a alguém', st.quem === 'Empréstimo') + '</div></div>' +
      '<div class="f" data-s="quem-recebi">' + lbl('De quem?') + '<div class="chips">' + chip('quem', 'Eu', 'Meu (salário, Uber…)', st.quem === 'Eu') + (o ? '' : nomesPessoas().map(n => chip('quem', n, n + ' me pagou', false)).join('')) + '</div></div>' +
      '<label class="f" data-s="emp">Para quem emprestou<input name="nomeEmp" list="dl-nomes" value="' + esc(o && o.pessoa || '') + '" placeholder="nome"></label>' +
      '<datalist id="dl-nomes">' + nomesPessoas().map(n => '<option value="' + esc(n) + '">').join('') + '</datalist>' +
      '<div data-s="cartao" style="display:flex;flex-direction:column;gap:12px">' +
      '<div class="row"><label class="f">Parcelas<input name="parcelas" type="number" min="1" max="48" inputmode="numeric" value="1"></label><label class="f">Loja<input name="loja" list="dl-lojas" placeholder="ex.: Frangolândia"></label></div>' +
      '<label class="small" style="display:flex;gap:6px;align-items:center"><input type="checkbox" name="total" style="width:auto"> o valor digitado é o total da compra (divide pelas parcelas)</label>' +
      '<details><summary class="small">Banco colocou em outra fatura?</summary><label class="f" style="margin-top:6px">1ª fatura (mês de vencimento)<input name="fatura1" type="month"></label></details>' +
      '<div class="hint" data-info>—</div><datalist id="dl-lojas">' + lojasFreq().map(l => '<option value="' + esc(l) + '">').join('') + '</datalist></div>' +
      '<div class="row"><label class="f" data-s="cat">Categoria<select name="categoria">' + opcoesCategoria(o && o.categoria) + '</select></label>' +
      '<label class="f">Data<input name="data" type="date" value="' + esc(o && o.data || hoje) + '" required></label></div>' +
      '<label class="f" data-s="desc">Descrição (opcional)<input name="desc" list="dl-mov" value="' + esc(o && kindDe(o) === 'comum' ? o.desc || '' : '') + '" placeholder="ex.: Uber, conserto, mercado"></label>' +
      '<datalist id="dl-mov">' + descs.map(d => '<option value="' + esc(d) + '">').join('') + '</datalist>' +
      '<label class="f" data-s="obs">Observação<input name="obs" value="' + esc(o && o.obs || '') + '"></label>' + camposCaixaHTML(o && o.caixa) + '</div>';
    return h;
  }
  function ligarNovo(form, orig, aoSalvar) {
    const F = form.elements;
    const press = (g, v) => form.querySelectorAll('[data-g="' + g + '"]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.v === v)));
    function vis() {
      const modo = F.modo.value;
      if (modo !== 'gastei' && cartaoPor(F.como.value)) { F.como.value = 'conta'; press('como', 'conta'); }
      const isCartao = modo === 'gastei' && !!cartaoPor(F.como.value);
      const ok = isCartao ? ['Eu'].concat(S.config.pessoas.map(p => p.nome)) : modo === 'gastei' ? ['Eu', 'Empréstimo'] : ['Eu'];
      if (!ok.includes(F.quem.value)) { F.quem.value = 'Eu'; press('quem', 'Eu'); }
      const quem = F.quem.value, emp = modo === 'gastei' && !isCartao && quem === 'Empréstimo';
      const show = { mover: modo === 'mover', como: modo !== 'mover', 'quem-cartao': isCartao, 'quem-conta': modo === 'gastei' && !isCartao, 'quem-recebi': modo === 'recebi', emp, cartao: isCartao, cat: modo === 'gastei' && !emp, desc: modo !== 'mover' && !emp, obs: modo !== 'mover' && !isCartao && F.categoria.value !== CAT_CAIXA, caixa: modo === 'gastei' && !emp && F.categoria.value === CAT_CAIXA };
      form.querySelectorAll('[data-s]').forEach(el => { el.hidden = !show[el.dataset.s]; });
      form.querySelectorAll('.chip[data-g="como"][data-t="cartao"]').forEach(b => { b.hidden = modo !== 'gastei'; });
      F.data.previousSibling.textContent = modo === 'recebi' ? 'Data (futura = previsão)' : isCartao ? 'Data da compra' : 'Data';
      info();
    }
    function info() {
      const el = form.querySelector('[data-info]'); if (!el || el.closest('[data-s]').hidden) return;
      const d = F.data.value, c = F.como.value, n = Math.max(1, +F.parcelas.value || 1);
      let v = parseValor(F.valor.value); if (F.total.checked && v) v = v / n;
      const f = F.fatura1.value || faturaCalc(d, c); const cc = cartaoPor(c);
      el.innerHTML = f && cc ? 'Cai na fatura de <b>' + mesNome(f) + '</b> do ' + esc(c) + ' (vence ' + dBR(dataNoMes(f, cc.venc)) + ')' + (n > 1 ? ' até <b>' + mesNome(addM(f, n - 1)) + '</b>' : '') + (v ? ' · ' + n + 'x de <b>' + fmt(v) + '</b>' : '') : 'Escolha o cartão e a data.';
    }
    form.addEventListener('click', e => {
      const b = e.target.closest('[data-g]'); if (!b) return;
      const g = b.dataset.g, v = b.dataset.v;
      if (g === 'quem' && F.modo.value === 'recebi' && v !== 'Eu') { const val = parseValor(F.valor.value); dialogoRecebi(v, { bolso: F.como.value, valor: isFinite(val) && val > 0 ? val : null }); return; }
      F[g].value = v; press(g, v);
      if (g === 'modo' && !orig) S.ui.modo = v;
      vis();
    });
    let catMexida = !!(orig && orig.categoria);
    F.categoria.addEventListener('change', () => { catMexida = true; vis(); });
    F.loja.addEventListener('change', () => {
      if (F.fornecedor && !F.fornecedor.value) F.fornecedor.value = F.loja.value.trim().toUpperCase();
      if (catMexida) return; const lj = F.loja.value.trim().toUpperCase();
      const ult = [...S.lancs.values()].filter(l => (l.loja || '').toUpperCase() === lj && l.categoria).sort((a, b) => (a.data < b.data ? 1 : -1))[0];
      if (ult) { F.categoria.value = ult.categoria; vis(); }
    });
    ['input', 'change'].forEach(ev => form.addEventListener(ev, info));
    if (!orig && S.ui.catCaixa) { S.ui.catCaixa = false; if ([...F.categoria.options].some(op => op.value === CAT_CAIXA)) { F.categoria.value = CAT_CAIXA; catMexida = true; } }
    vis();
    if (!orig) setTimeout(() => { try { F.valor.focus({ preventScroll: true }); } catch (e) { /* sem foco */ } }, 50);
    form.addEventListener('submit', async e => {
      e.preventDefault();
      let v = parseValor(F.valor.value);
      if (!isFinite(v) || v === 0) { toast('Digite o valor.'); F.valor.focus(); return; }
      v = Math.abs(v);
      const modo = F.modo.value, como = F.como.value, quem = F.quem.value, data = F.data.value || hojeISO();
      const botao = form.querySelector('button[type=submit]'); if (botao) botao.disabled = true;
      const fim = ok => { if (botao) botao.disabled = false; if (ok) { if (aoSalvar) aoSalvar(); } };
      const base = { id: (orig && orig.id) || novoId('m'), data };
      const ehCaixa = !form.querySelector('[data-s="caixa"]').hidden && !!F.fornecedor;
      if (orig && orig.criadoEm) base.criadoEm = orig.criadoEm; else if (!orig) base.criadoEm = agoraISO();
      let m;
      if (modo === 'mover') {
        const saque = F.mover.value !== 'deposito';
        m = Object.assign(base, { kind: 'transf', de: saque ? 'conta' : 'dinheiro', para: saque ? 'dinheiro' : 'conta', valor: r2(v) });
      } else if (modo === 'gastei' && cartaoPor(como)) {
        const n = Math.max(1, Math.round(+F.parcelas.value || 1));
        if (F.total.checked) v = r2(v / n);
        const l = { id: novoId('l'), data, cartao: como, pessoa: quem || 'Eu', categoria: F.categoria.value, loja: F.loja.value.trim().toUpperCase(), desc: F.desc.value.trim().toUpperCase(), valor: r2(v), parcelas: n, fatura1: F.fatura1.value || null };
        if (ehCaixa) { if (!l.desc) l.desc = l.loja; l.caixa = await caixaDoForm(F, null, l.id); }
        gravLS('fin-ultcartao', como); gravLS('fin-ultcomo', como);
        return fim(await guardar(() => salvarLancs([l]), 'Lançado · fatura ' + mesNome(faturaDe(l)) + ' do ' + como));
      } else if (modo === 'gastei' && quem === 'Empréstimo') {
        const nome = normNome(F.nomeEmp.value);
        if (!nome) { toast('Escreva para quem emprestou.'); F.nomeEmp.focus(); return fim(false); }
        m = Object.assign(base, { kind: 'emprestimo', bolso: como, pessoa: nome, valor: -r2(v), obs: F.obs.value.trim() });
      } else {
        const cat = modo === 'gastei' ? F.categoria.value : '';
        m = Object.assign(base, { bolso: como, valor: r2(modo === 'gastei' ? -v : v), categoria: cat, desc: F.desc.value.trim() || (modo === 'gastei' ? (cat ? cat.charAt(0) + cat.slice(1).toLowerCase() : 'Gasto') : 'Entrada'), obs: F.obs.value.trim() });
        if (ehCaixa) { m.desc = m.desc.toUpperCase(); m.caixa = await caixaDoForm(F, orig && orig.caixa, m.id); }
        else if (orig && orig.caixa && orig.caixa.foto) FOTOS.del(orig.caixa.foto).catch(() => {});
      }
      if (modo !== 'mover') gravLS('fin-ultcomo', como);
      const msg = (orig ? 'Alterado' : 'Lançado') + (m.data > hojeISO() ? ' como previsão' : modo === 'mover' ? ' · ' + (m.de === 'conta' ? 'saque' : 'depósito') : ' · ' + (m.bolso === 'dinheiro' ? 'carteira' : 'conta'));
      fim(await guardar(() => salvarMov(m), msg));
    });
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
    const k = kindDe(m);
    const apagar = async () => { if (await guardar(async () => { await DB.del([id]); S.movs.delete(id); }, 'Apagado')) d.close(); };
    let d;
    if (k === 'ajuste') {
      d = dialogo('<div class="card-head"><h2>' + esc(descMov(m)) + '</h2><button class="btn sm" data-x>Fechar</button></div>' +
        '<p class="small" style="margin:0">Na conferência de ' + dBRano(m.data) + ' o ' + (bolsoDe(m) === 'dinheiro' ? 'dinheiro contado na carteira' : 'banco') + ' estava <b class="num">' + fmt(m.valor) + '</b> ' + (m.valor < 0 ? 'abaixo' : 'acima') + ' do que o app calculava. É dinheiro que ' + (m.valor < 0 ? 'saiu' : 'entrou') + ' sem ser lançado.</p>' +
        '<p class="small muted" style="margin:0">Este registro é só um lembrete: não muda nenhum saldo. Se você lançar o que faltava, pode apagá-lo.</p><div class="btns"><button class="btn bad" type="button" data-del>Apagar</button></div>');
      d.querySelector('[data-x]').onclick = () => d.close();
      botaoApagar(d.querySelector('[data-del]'), apagar);
      return;
    }
    if (k === 'caixaimport') return dialogoCaixaItem('m', m.id);
    if (k === 'reposicao') {
      d = dialogo('<div class="card-head"><h2>Reposição do caixa</h2><button class="btn sm" data-x>Fechar</button></div>' + (m.fech ? '<p class="small muted" style="margin:0">Já entrou num caixa fechado: não dá para mudar.</p>' :
        '<form autocomplete="off"><div style="display:flex;flex-direction:column;gap:12px"><label class="f">Valor<input name="valor" class="valor-in" inputmode="decimal" value="' + esc(String(m.valor).replace('.', ',')) + '"></label><label class="f">Data<input name="data" type="date" value="' + esc(m.data) + '"></label>' +
        '<div class="btns"><button class="btn pri" type="submit" style="flex:1">Salvar</button><button class="btn bad" type="button" data-del>Apagar</button></div></div></form>'));
      d.querySelector('[data-x]').onclick = () => d.close();
      if (m.fech) return;
      d.querySelector('form').addEventListener('submit', async e => { e.preventDefault(); const v = parseValor(e.target.elements.valor.value); if (!isFinite(v) || v <= 0) { toast('Digite o valor.'); return; } if (await guardar(() => salvarMov(Object.assign({}, m, { valor: r2(v), data: e.target.elements.data.value || m.data })), 'Alterado')) d.close(); });
      botaoApagar(d.querySelector('[data-del]'), apagar);
      return;
    }
    if (k === 'repasse' || k === 'devolucao') {
      const p = S.config.pessoas.find(x => x.nome === m.pessoa);
      const ultimo = k === 'repasse' && p && p.devolveuAte === m.mesCartao;
      let bolso = bolsoDe(m);
      d = dialogo('<div class="card-head"><h2>' + esc(descMov(m)) + '</h2><button class="btn sm" data-x>Fechar</button></div><form autocomplete="off"><div style="display:flex;flex-direction:column;gap:12px">' +
        (k === 'repasse' ? '<p class="small muted" style="margin:0">Valor da fatura de ' + mesNome(m.mesCartao) + ': <b class="num">' + fmt(m.valor) + '</b>. Para mudar o valor, desfaça o acerto (apagar) e registre de novo.</p>' : '<label class="f">Valor<input name="valor" class="valor-in" inputmode="decimal" value="' + esc(String(m.valor).replace('.', ',')) + '"></label>') +
        '<div class="f"><span class="small" style="font-weight:600;color:var(--ink-2)">Entrou em</span><div class="chips" data-g="bolso">' + ['conta', 'dinheiro'].map(b => '<button type="button" class="chip" data-v="' + b + '" aria-pressed="' + (b === bolso) + '">' + BOLSO_NOME[b] + '</button>').join('') + '</div></div>' +
        '<label class="f">Data<input name="data" type="date" value="' + esc(m.data) + '"></label>' +
        '<div class="btns"><button class="btn pri" type="submit" style="flex:1">Salvar</button><button class="btn bad" type="button" data-del>Apagar</button></div></div></form>');
      d.querySelector('[data-x]').onclick = () => d.close();
      d.querySelector('[data-g="bolso"]').addEventListener('click', e => { const b = e.target.closest('.chip'); if (!b) return; bolso = b.dataset.v; d.querySelectorAll('[data-g="bolso"] .chip').forEach(x => x.setAttribute('aria-pressed', String(x === b))); });
      d.querySelector('form').addEventListener('submit', async e => {
        e.preventDefault(); const F = e.target.elements;
        const n = Object.assign({}, m, { bolso, data: F.data.value || m.data });
        if (F.valor) { const v = parseValor(F.valor.value); if (!isFinite(v) || v <= 0) { toast('Digite o valor.'); return; } n.valor = r2(v); }
        if (await guardar(() => salvarMov(n), 'Alterado')) d.close();
      });
      botaoApagar(d.querySelector('[data-del]'), async () => {
        if (k === 'devolucao') return apagar();
        if (!ultimo) { toast('Apague primeiro os recebimentos de cartão mais recentes de ' + m.pessoa + '.', 5000); return; }
        await desfazerAcerto(m.pessoa); d.close();
      });
      return;
    }
    d = dialogo('<div class="card-head"><h2>Editar lançamento</h2><button class="btn sm" data-x>Fechar</button></div><form autocomplete="off">' + formNovo(m) +
      '<div class="btns" style="margin-top:12px"><button class="btn pri" type="submit" style="flex:1">Salvar</button><button class="btn bad" type="button" data-del>Apagar</button></div></form>');
    d.querySelector('[data-x]').onclick = () => d.close();
    ligarNovo(d.querySelector('form'), m, () => d.close());
    botaoApagar(d.querySelector('[data-del]'), apagar);
  }
  function botaoApagar(b, fn) {
    let armado = false;
    b.addEventListener('click', () => { if (!armado) { armado = true; b.textContent = 'Toque de novo para apagar'; setTimeout(() => { armado = false; b.textContent = 'Apagar'; }, 3500); return; } fn(); });
  }
  // Conferir banco / contar carteira: o app mostra quanto calcula; "Bate" confirma com um toque
  function dialogoConferir(bolso) {
    const banco = bolso === 'conta', P = C.proj, hoje = C.hoje;
    const itens = banco ? P.eventos.filter(e => e.ref && !e.atrasado && e.data <= hoje && ['conta', 'fatura', 'devolucao'].includes(e.ref.tipo)) : [];
    const X0 = banco ? C.tot.banco : C.tot.carteira;
    const ult = banco ? S.config.saldo : S.config.carteira;
    const d = dialogo('<div class="card-head"><h2>' + (banco ? 'Conferir banco' : 'Contar carteira') + '</h2><button class="btn sm" data-x>Fechar</button></div>' +
      '<p style="margin:0">O app calcula <b class="num" data-calc>' + fmt(X0) + '</b> ' + (banco ? 'na conta hoje. Bate com o app do banco?' : 'na carteira. Conte o dinheiro: bate?') + '</p>' +
      (itens.length ? '<div class="f"><span class="small" style="font-weight:600;color:var(--ink-2)">Isso já saiu/entrou? Desmarque o que ainda não aconteceu.</span>' +
        itens.map((e, i) => '<label class="small" style="display:flex;gap:8px;align-items:center"><input type="checkbox" data-i="' + i + '" checked style="width:auto"><span style="flex:1">' + esc(e.desc) + ' · ' + dBR(e.data) + '</span><b class="num ' + (e.valor < 0 ? 'neg' : 'pos') + '">' + fmt(e.valor) + '</b></label>').join('') + '</div>' : '') +
      '<button class="btn pri" type="button" data-bate>Bate</button>' +
      '<form autocomplete="off"><div style="display:flex;flex-direction:column;gap:8px"><label class="f">Não bate? ' + (banco ? 'O banco mostra' : 'Contei') + '<input name="valor" class="valor-in" inputmode="decimal" placeholder="0,00"></label>' +
      '<button class="btn" type="submit">Salvar este valor</button></div></form>' +
      (ult && ult.data > '2000-01-01' ? '<p class="small muted" style="margin:0">Última conferência: ' + dBRano(ult.data) + '.</p>' : ''));
    d.querySelector('[data-x]').onclick = () => d.close();
    const desmarcados = () => [...d.querySelectorAll('input[data-i]')].filter(cb => !cb.checked).map(cb => itens[+cb.dataset.i]);
    const calcX = () => r2(X0 - desmarcados().reduce((a, e) => a + e.valor, 0));
    d.querySelectorAll('input[data-i]').forEach(cb => cb.addEventListener('change', () => { d.querySelector('[data-calc]').textContent = fmt(calcX()); }));
    async function salvar(real) {
      const X = calcX(), em = agoraISO(), dia = hojeISO();
      const marcados = new Set(itens.filter(e => !desmarcados().includes(e)));
      // avança "pago até" / "acertou até" só em sequência, mês a mês
      const grupos = {};
      itens.forEach(e => { const k = e.ref.tipo + '|' + e.ref.nome; (grupos[k] = grupos[k] || []).push(e); });
      const atrasado = new Set(P.atrasados.filter(e => e.ref).map(e => e.ref.tipo + '|' + e.ref.nome));
      for (const k in grupos) {
        if (atrasado.has(k)) continue; // tem mês mais antigo pendente: fica para marcar no Painel
        for (const e of grupos[k].sort((a, b) => a.ref.mes < b.ref.mes ? -1 : 1)) {
          if (!marcados.has(e)) break;
          const r = e.ref;
          if (r.tipo === 'conta') S.config.contas.find(x => x.nome === r.nome).pagaAte = r.mes;
          if (r.tipo === 'fatura') cartaoPor(r.nome).pagaAte = r.mes;
          if (r.tipo === 'devolucao') S.config.pessoas.find(x => x.nome === r.nome).devolveuAte = r.mes;
        }
      }
      if (banco) S.config.saldo = { valor: r2(real), data: dia, em }; else S.config.carteira = { valor: r2(real), data: dia, em };
      const dif = r2(real - X);
      const aj = Math.abs(dif) >= 0.01 ? { id: novoId('m'), kind: 'ajuste', bolso, valor: dif, data: dia, criadoEm: em } : null;
      const ok = await guardar(async () => { await salvarConfig(); if (aj) await salvarMov(aj); },
        aj ? (banco ? 'Banco' : 'Carteira') + ' atualizado · diferença de ' + fmt(dif) + ' registrada como "não lançado"' : (banco ? 'Banco conferido' : 'Carteira conferida'));
      if (ok) d.close();
    }
    d.querySelector('[data-bate]').addEventListener('click', () => salvar(calcX()));
    d.querySelector('form').addEventListener('submit', e => {
      e.preventDefault(); const v = parseValor(e.target.elements.valor.value);
      if (!isFinite(v)) { toast('Digite o valor.'); return; }
      salvar(v);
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
  /* ---------- taxas oficiais do Banco Central (CDI = série 12, Selic = série 11, % ao dia útil; IPCA = série 433, % no mês) ---------- */
  const SERIES = { CDI: 12, SELIC: 11, IPCA: 433 };
  const TAXAS = {};
  function lerTaxas(ix) {
    if (!TAXAS[ix]) { try { TAXAS[ix] = JSON.parse(lerLS('fin-taxa-' + ix) || 'null'); } catch (e) { TAXAS[ix] = null; } }
    return TAXAS[ix];
  }
  async function carregarTaxas() {
    const usados = {};
    for (const iv of (S.config && S.config.investimentos) || []) if (iv.indexador && SERIES[iv.indexador] && (iv.hist || []).length) {
      let d0 = iv.hist.map(h => h.data).sort()[0];
      if (iv.indexador === 'IPCA') { d0 = d0.slice(0, 8) + '01'; const m13 = addM(hojeISO().slice(0, 7), -13) + '-01'; if (m13 < d0) d0 = m13; } // IPCA vem datado no dia 1º; 12 meses para projetar
      if (!usados[iv.indexador] || d0 < usados[iv.indexador]) usados[iv.indexador] = d0;
    }
    const hoje = hojeISO(), br = iso => iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4);
    let mudou = false;
    for (const [ix, d0] of Object.entries(usados)) {
      const c = lerTaxas(ix);
      if (c && c.de <= d0 && c.buscado === hoje) continue;
      const de = c && c.de <= d0 ? c.ate : d0;
      try {
        const r = await fetch('https://api.bcb.gov.br/dados/serie/bcdata.sgs.' + SERIES[ix] + '/dados?formato=json&dataInicial=' + br(de) + '&dataFinal=' + br(hoje));
        if (!r.ok) throw new Error('Banco Central respondeu ' + r.status);
        const arr = await r.json(); const n = c && c.de <= d0 ? c : { de: d0, ate: d0, d: {} };
        for (const x of arr) { const iso = x.data.slice(6, 10) + '-' + x.data.slice(3, 5) + '-' + x.data.slice(0, 2); n.d[iso] = +x.valor; if (iso > n.ate) n.ate = iso; }
        n.buscado = hoje; TAXAS[ix] = n; gravLS('fin-taxa-' + ix, JSON.stringify(n)); mudou = true;
      } catch (e) { console.warn('taxas ' + ix + ': ' + (e.message || e)); }
    }
    return mudou;
  }
  // fator de juros dos dias úteis em (de, ate]
  function fatorJuros(ix, pct, de, ate) {
    const t = lerTaxas(ix); if (!t || !(ate > de)) return 1;
    let f = 1; for (const [d, v] of Object.entries(t.d)) if (d > de && d <= ate) f *= 1 + v / 100 * pct / 100;
    return f;
  }
  // ---------- IPCA + taxa fixa (Tesouro IPCA+ e parecidos) ----------
  const isoMais = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const diasEntre = (de, ate) => Math.round((Date.parse(ate) - Date.parse(de)) / 864e5);
  // dias úteis (segunda a sexta, sem contar feriados) em (de, ate]
  function diasUteis(de, ate) {
    const n = diasEntre(de, ate); if (n <= 0) return 0;
    const sem = Math.floor(n / 7); let u = sem * 5, w = new Date(de + 'T12:00:00Z').getUTCDay();
    for (let i = 0; i < n % 7; i++) { w = (w + 1) % 7; if (w && w < 6) u++; }
    return u;
  }
  // IPCA do mês (%); mês ainda sem número publicado usa o último conhecido
  const ipcaMes = (t, ym) => t.d[ym + '-01'] != null ? t.d[ym + '-01'] : t.d[t.ate] || 0;
  function fatorIPCA(taxa, de, ate) {
    const t = lerTaxas('IPCA'); if (!t || !(ate > de)) return 1;
    let f = Math.pow(1 + taxa / 100, diasUteis(de, ate) / 252), cur = de;
    while (cur < ate) { // IPCA proporcional aos dias de cada mês
      const ym = isoMais(cur, 1).slice(0, 7), [y, m] = ym.split('-').map(Number), D = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const fimMes = ym + '-' + pad(D), seg = ate < fimMes ? ate : fimMes;
      f *= Math.pow(1 + ipcaMes(t, ym) / 100, diasEntre(cur, seg) / D); cur = seg;
    }
    return f;
  }
  // IPCA dos últimos 12 meses publicados (% no ano), usado para projetar o futuro
  function ipca12() {
    const t = lerTaxas('IPCA'); if (!t) return null;
    const ks = Object.keys(t.d).sort().slice(-12); if (ks.length < 12) return null;
    return (ks.reduce((a, k) => a * (1 + t.d[k] / 100), 1) - 1) * 100;
  }
  const fatorIx = (iv, de, ate) => iv.indexador === 'IPCA' ? fatorIPCA(+iv.taxa || 0, de, ate) : fatorJuros(iv.indexador, +iv.pct || 100, de, ate);
  // "faltam 13 anos e 8 meses"
  function faltaTexto(de, ate) {
    let m = (+ate.slice(0, 4) - +de.slice(0, 4)) * 12 + (+ate.slice(5, 7) - +de.slice(5, 7)); if (+ate.slice(8, 10) < +de.slice(8, 10)) m--;
    if (m < 1) { const d = diasEntre(de, ate); return d + (d === 1 ? ' dia' : ' dias'); }
    const a = Math.floor(m / 12), r = m % 12;
    return [a ? a + (a === 1 ? ' ano' : ' anos') : '', r ? r + (r === 1 ? ' mês' : ' meses') : ''].filter(Boolean).join(' e ');
  }
  // IR regressivo sobre o ganho de cada aplicação, pela idade dela
  const aliquotaIR = dias => dias <= 180 ? 0.225 : dias <= 360 ? 0.2 : dias <= 720 ? 0.175 : 0.15;
  const ehIsento = iv => !!iv.isento || iv.tipo === 'Poupança';
  function invResumo(iv) {
    let atual = 0, aport = 0, ultSaldo = null;
    const hs = (iv.hist || []).map((h, i) => Object.assign({ i }, h)).sort((a, b) => a.data < b.data ? -1 : a.data > b.data ? 1 : a.i - b.i);
    const ix = SERIES[iv.indexador] ? iv.indexador : null, pct = +iv.pct || 100, taxa = +iv.taxa || 0, hoje = hojeISO();
    let lotes = [], ultData = null, estimado = 0;
    const crescer = ate => { if (!ix || !ultData || !(ate > ultData)) return; const f = fatorIx(iv, ultData, ate); if (f !== 1) { atual *= f; lotes.forEach(l => { l.valor *= f; }); } };
    const escalar = novo => { const tot = lotes.reduce((a, l) => a + l.valor, 0); if (tot > 0) lotes.forEach(l => { l.valor *= novo / tot; }); };
    for (const h of hs) {
      if (ix && h.data > hoje) break; // com rendimento calculado, só conta o que já aconteceu
      crescer(h.data); ultData = h.data;
      if (h.tipo === 'aporte') { atual += h.valor; aport += h.valor; lotes.push({ data: h.data, principal: h.valor, valor: h.valor }); }
      else if (h.tipo === 'resgate') { const tot = lotes.reduce((a, l) => a + l.valor, 0); if (tot > 0) { const k = Math.max(0, 1 - h.valor / tot); lotes.forEach(l => { l.valor *= k; l.principal *= k; }); } atual -= h.valor; aport -= h.valor; }
      else if (h.tipo === 'saldo') {
        if (atual === 0 && aport === 0) aport = h.valor; /* valor que já existia = aplicado */
        if (!lotes.length) lotes.push({ data: h.data, principal: h.valor, valor: h.valor }); else escalar(h.valor);
        atual = h.valor; ultSaldo = h.data;
      }
    }
    if (ix && ultData) { const a0 = atual; crescer(hoje); estimado = atual - a0; }
    let ir = 0;
    if (ix && !ehIsento(iv)) for (const l of lotes) { const g = l.valor - l.principal; if (g > 0) ir += g * aliquotaIR((new Date(hoje) - new Date(l.data)) / 864e5); }
    const t = ix ? lerTaxas(ix) : null;
    // vencimento: quanto falta e quanto deve valer no dia (projeção com as taxas de hoje)
    const venc = /^\d{4}-\d{2}-\d{2}$/.test(iv.venc || '') ? iv.venc : null;
    let proj = null, projLiq = null, projHoje = null, ipcaAno = null;
    if (venc && venc > hoje && ix && t && atual > 0) {
      const du = diasUteis(hoje, venc); let f = 1;
      if (ix === 'IPCA') { ipcaAno = ipca12(); const real = Math.pow(1 + taxa / 100, du / 252); projHoje = atual * real; f = ipcaAno == null ? null : real * Math.pow(1 + ipcaAno / 100, diasEntre(hoje, venc) / 365); }
      else { const v = t.d[t.ate]; f = v == null ? null : Math.pow(1 + v / 100 * pct / 100, du); }
      if (f) {
        proj = atual * f; let irV = 0;
        if (!ehIsento(iv)) for (const l of lotes) { const g = l.valor * f - l.principal; if (g > 0) irV += g * aliquotaIR(diasEntre(l.data, venc)); }
        projLiq = proj - irV;
      }
    }
    return { atual: r2(atual), aport: r2(aport), rend: r2(atual - aport), ultSaldo, hs, ix, pct, taxa, estimado: r2(estimado), desde: ultData, taxasAte: t ? t.ate : null, ir: r2(ir), liquido: r2(atual - ir),
      venc, falta: venc && venc > hoje ? faltaTexto(hoje, venc) : null, proj: proj == null ? null : r2(proj), projLiq: projLiq == null ? null : r2(projLiq), projHoje: projHoje == null ? null : r2(projHoje), ipcaAno };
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
        (x.venc ? '<div class="small"><b>' + (x.falta ? 'Vence em ' + dBRano(x.venc).replace(/\/(\d\d)$/, '/' + x.venc.slice(0, 4)) + '</b> · faltam ' + x.falta : 'Venceu em ' + dBRano(x.venc).replace(/\/(\d\d)$/, '/' + x.venc.slice(0, 4)) + '</b>') +
          (x.proj != null ? '<br>No vencimento deve valer ≈ <b class="num">' + fmt(x.proj) + '</b>' + (x.projLiq != null && x.projLiq < x.proj - 0.004 ? ' (≈ ' + fmt(x.projLiq) + ' depois do IR)' : '') +
            (x.ix === 'IPCA' ? ', supondo IPCA de ' + x.ipcaAno.toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + '% ao ano (o dos últimos 12 meses). Em dinheiro de hoje ≈ <b class="num">' + fmt(x.projHoje) + '</b>.' : ', se a taxa de hoje continuar igual.') : '') + '</div>' : '') +
        (x.ix ? '<div class="hint" style="margin:0">' + (x.taxasAte ? 'Estimado com ' + (x.ix === 'IPCA' ? 'IPCA + ' + String(x.taxa).replace('.', ',') + '% ao ano (IPCA do Banco Central até ' + mesNome(x.taxasAte) + '; mês sem número ainda usa o último)' : String(x.pct).replace('.', ',') + '% ' + (x.ix === 'CDI' ? 'do CDI' : 'da Selic') + ' (taxas do Banco Central até ' + dBRano(x.taxasAte) + ')') + (x.estimado > 0.004 ? ': rendeu <b>' + fmt(x.estimado) + '</b> desde ' + dBRano(x.desde) : '') + '. ' +
          (ehIsento(iv) ? 'Sem IR.' : 'Se resgatar hoje, depois do IR ≈ <b>' + fmt(x.liquido) + '</b> (IR ' + fmt(x.ir) + ').') + ' Confira com o banco de vez em quando em <b>Atualizar saldo</b>.' : 'Ainda sem as taxas do Banco Central (precisa de internet). Mostrando o último saldo.') + '</div>' : '') +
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
      '<div class="row"><label class="f">Rende<select name="indexador"><option value="">Não calcular</option><option value="CDI"' + (o.indexador === 'CDI' ? ' selected' : '') + '>% do CDI</option><option value="SELIC"' + (o.indexador === 'SELIC' ? ' selected' : '') + '>% da Selic</option><option value="IPCA"' + (o.indexador === 'IPCA' ? ' selected' : '') + '>IPCA + taxa fixa</option></select></label>' +
      '<label class="f" data-campo="pct">Percentual<input name="pct" inputmode="decimal" value="' + esc(String(o.pct || 100).replace('.', ',')) + '"></label>' +
      '<label class="f" data-campo="taxa">Taxa fixa (% ao ano)<input name="taxa" inputmode="decimal" value="' + esc(o.taxa ? String(o.taxa).replace('.', ',') : '') + '" placeholder="ex.: 7,23"></label></div>' +
      '<label class="f">Vencimento (opcional)<input name="venc" type="date" value="' + esc(o.venc || '') + '"></label>' +
      '<label class="small" style="display:flex;gap:6px;align-items:center"><input type="checkbox" name="isento" style="width:auto"' + (o.isento ? ' checked' : '') + '> isento de IR (LCI, LCA; poupança já é isenta)</label>' +
      '<p class="small muted" style="margin:0">Com "Rende" escolhido, o app usa as taxas oficiais do Banco Central para estimar o valor de hoje. Ex.: CDB de liquidez diária a 100% do CDI; Tesouro IPCA+ 2040 a IPCA + 7,23%.</p>' +
      (iv ? '' : '<label class="f">Quanto já tem aplicado hoje (opcional)<input name="inicial" inputmode="decimal" placeholder="0,00"></label>') +
      (iv ? '<label class="small" style="display:flex;gap:6px;align-items:center"><input type="checkbox" name="encerrado" style="width:auto"' + (o.encerrado ? ' checked' : '') + '> encerrado (some da previsão e do aporte planejado)</label>' : '') +
      '<div class="btns"><button class="btn pri" type="submit" style="flex:1">Salvar</button>' + (iv ? '<button class="btn bad" type="button" data-del>Apagar</button>' : '') + '</div></div></form>');
    d.querySelector('[data-x]').onclick = () => d.close();
    const selIx = d.querySelector('[name="indexador"]'), mostraCampos = () => { const ipca = selIx.value === 'IPCA'; d.querySelector('[data-campo="pct"]').style.display = ipca ? 'none' : ''; d.querySelector('[data-campo="taxa"]').style.display = ipca ? '' : 'none'; };
    selIx.addEventListener('change', mostraCampos); mostraCampos();
    d.querySelector('form').addEventListener('submit', async e => {
      e.preventDefault(); const F = e.target.elements;
      const venc = F.venc.value || '', taxa = r2(parseValor(F.taxa.value) || 0);
      if (venc && venc !== (o.venc || '') && venc <= hojeISO()) { toast('O vencimento precisa ser uma data futura.'); return; }
      if (F.indexador.value === 'IPCA' && !(taxa > 0)) { toast('Digite a taxa fixa ao ano (ex.: 7,23).'); return; }
      const novo = Object.assign(iv || { id: novoId('i'), hist: [] }, {
        nome: F.nome.value.trim(), tipo: F.tipo.value, instituicao: F.instituicao.value.trim(),
        meta: r2(parseValor(F.meta.value) || 0), aporteMensal: r2(parseValor(F.aporteMensal.value) || 0), diaAporte: Math.min(31, Math.max(1, +F.diaAporte.value || 5)),
        indexador: F.indexador.value, pct: r2(parseValor(F.pct.value) || 100), isento: F.isento.checked
      });
      if (F.indexador.value === 'IPCA') novo.taxa = taxa; else delete novo.taxa;
      if (venc) novo.venc = venc; else delete novo.venc;
      if (F.encerrado) novo.encerrado = F.encerrado.checked;
      if (!iv) {
        const ini = parseValor(F.inicial.value);
        if (isFinite(ini) && ini > 0) novo.hist.push({ tipo: 'saldo', data: hojeISO(), valor: r2(ini), obs: 'saldo inicial' });
        novo.aporteAte = C.mesHoje; // aporte planejado começa no mês que vem
        S.config.investimentos.push(novo);
      }
      if (await guardar(salvarConfig, 'Investimento salvo')) { d.close(); if (novo.indexador && await carregarTaxas()) render(); }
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
    const Rz = invResumo(iv), comEst = tipo === 'saldo' && !e && Rz.ix && Rz.taxasAte;
    const d = dialogo('<div class="card-head"><h2>' + tit + ' · ' + esc(iv.nome) + '</h2><button class="btn sm" data-x>Fechar</button></div><p class="small muted" style="margin:0">' + dica + '</p>' +
      (comEst ? '<p class="small" style="margin:0">O app estima <b class="num">' + fmt(Rz.atual) + '</b> hoje. <span data-dif></span></p>' : '') +
      '<form autocomplete="off"><div style="display:flex;flex-direction:column;gap:10px"><label class="f">Valor<input name="valor" class="valor-in" inputmode="decimal" required value="' + esc(e ? String(e.valor).replace('.', ',') : '') + '" placeholder="0,00"></label>' +
      '<div class="row"><label class="f">Data<input name="data" type="date" value="' + esc(e ? e.data : hojeISO()) + '"></label><label class="f">Observação<input name="obs" value="' + esc(e ? e.obs || '' : '') + '"></label></div>' +
      '<div class="btns"><button class="btn pri" type="submit" style="flex:1">Salvar</button>' + (e ? '<button class="btn bad" type="button" data-del>Apagar</button>' : '') + '</div></div></form>');
    d.querySelector('[data-x]').onclick = () => d.close();
    if (comEst) d.querySelector('form').elements.valor.addEventListener('input', ev => { const v = parseValor(ev.target.value), el = d.querySelector('[data-dif]'); el.textContent = isFinite(v) && v > 0 ? 'Diferença: ' + fmt(r2(v - Rz.atual)) + ' (' + ((v - Rz.atual) / Rz.atual * 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + '%). A conta recomeça deste valor.' : ''; });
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

  /* ---------- CAIXA DE OBRA (fundo fixo da empresa) ---------- */
  const CAT_CAIXA = 'CAIXA DE OBRA';
  const DOCS = ['CUPOM', 'NOTA', 'RECIBO'];
  const MESES_LONGO = ['JANEIRO', 'FEVEREIRO', 'MARÇO', 'ABRIL', 'MAIO', 'JUNHO', 'JULHO', 'AGOSTO', 'SETEMBRO', 'OUTUBRO', 'NOVEMBRO', 'DEZEMBRO'];
  const LIB_XLSX = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
  const LIB_PDF = 'https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js';
  function carregarScript(src) {
    return new Promise((res, rej) => {
      if (document.querySelector('script[src="' + src + '"]')) return res();
      const s = document.createElement('script'); s.src = src; s.onload = () => res(); s.onerror = () => { s.remove(); rej(new Error('sem internet para carregar a ferramenta de arquivos')); };
      document.head.appendChild(s);
    });
  }
  function baixar(blob, nome) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nome;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  }
  // fotos das notas: Supabase Storage (pasta do próprio usuário) ou, no modo local, o navegador
  const FOTOS = {
    async put(path, blob) {
      if (LOCAL) { gravLS('fin-foto:' + path, await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); })); return; }
      const { error } = await sb.storage.from('notas').upload(path, blob, { contentType: 'image/jpeg', upsert: true });
      if (error) throw error;
    },
    async url(path) {
      if (LOCAL) return lerLS('fin-foto:' + path);
      const { data, error } = await sb.storage.from('notas').createSignedUrl(path, 3600);
      if (error) throw error; return data.signedUrl;
    },
    async del(path) {
      if (LOCAL) { try { localStorage.removeItem('fin-foto:' + path); } catch (e) { /* nada */ } return; }
      await sb.storage.from('notas').remove([path]);
    }
  };
  async function comprimirFoto(file) {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('não consegui abrir a foto')); i.src = URL.createObjectURL(file); });
    const M = 1600, k = Math.min(1, M / Math.max(img.naturalWidth, img.naturalHeight));
    const cv = document.createElement('canvas'); cv.width = Math.round(img.naturalWidth * k); cv.height = Math.round(img.naturalHeight * k);
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height); URL.revokeObjectURL(img.src);
    return new Promise(res => cv.toBlob(res, 'image/jpeg', 0.72));
  }
  async function enviarFoto(file, itemId) {
    const blob = await comprimirFoto(file);
    const path = (S.user ? S.user.id : 'local') + '/' + itemId + '-' + Date.now().toString(36) + '.jpg';
    await FOTOS.put(path, blob); return path;
  }
  // todos os gastos do caixa (cartão ou fora dele) num formato só
  function caixaItens() {
    const out = [];
    for (const l of S.lancs.values()) if (l.caixa) out.push({ ref: 'l', o: l, id: l.id, data: l.data, desc: l.desc || l.loja || '', valor: r2((+l.valor || 0) * Math.max(1, +l.parcelas || 1)), como: l.cartao });
    for (const m of S.movs.values()) if (m.caixa) out.push({ ref: 'm', o: m, id: m.id, data: m.data, desc: m.desc || '', valor: r2(Math.abs(+m.valor || 0)), como: kindDe(m) === 'caixaimport' ? 'planilha' : BOLSO_NOME[bolsoDe(m)] });
    out.forEach(i => { const c = i.o.caixa; i.fornecedor = c.fornecedor || ''; i.doc = c.doc || ''; i.obra = c.obra || ''; i.foto = c.foto || null; i.fech = c.fech || null; });
    return out.sort((a, b) => a.data < b.data ? -1 : a.data > b.data ? 1 : 0);
  }
  function caixaEstado() {
    const cx = S.config && S.config.caixa; if (!cx) return null;
    const fs = cx.fechamentos || [], ult = fs[fs.length - 1];
    const saldoAnt = ult ? ult.saldoFinal : +cx.saldoInicial || 0;
    const reps = [...S.movs.values()].filter(m => kindDe(m) === 'reposicao' && !m.fech).sort((a, b) => a.data < b.data ? -1 : 1);
    const deposito = r2((ult ? 0 : +cx.depositoInicial || 0) + reps.reduce((a, m) => a + (+m.valor || 0), 0));
    const abertos = caixaItens().filter(i => !i.fech);
    const total = r2(abertos.reduce((a, i) => a + i.valor, 0));
    return { cx, ult, saldoAnt, reps, deposito, abertos, total, saldo: r2(saldoAnt + deposito - total), semFoto: abertos.filter(i => !i.foto).length };
  }
  const codigoObra = nome => ((S.config.caixa.obras || []).find(o => semAcento(o.nome) === semAcento(nome)) || {}).codigo || '';
  function porObra(itens) {
    const m = {}; itens.forEach(i => { const k = i.obra || '(sem obra)'; m[k] = r2((m[k] || 0) + i.valor); });
    return Object.entries(m).sort((a, b) => b[1] - a[1]);
  }

  function vCaixa(main) {
    const E = caixaEstado();
    if (!E) {
      main.innerHTML = '<section class="card"><h2>Caixa de obra</h2><p class="small" style="margin:0">Aqui fica o fundo fixo da empresa: cada gasto com obra, fornecedor, tipo de documento e foto da nota. No fim, <b>Fechar caixa</b> gera a planilha no modelo da empresa e um PDF com as notas.</p>' +
        '<p class="small muted" style="margin:0">Para começar, importe a sua planilha de caixa (.xlsx). O app pega seu nome, o fundo, o saldo anterior, o depósito, os gastos ainda não prestados e os códigos das obras.</p>' +
        '<div class="btns"><label class="btn pri" style="cursor:pointer">Importar planilha do caixa…<input type="file" id="impcx" accept=".xlsx" hidden></label><button class="btn" data-act="cxzero">Começar sem planilha</button></div></section>';
      document.getElementById('impcx').addEventListener('change', importarCaixa);
      return;
    }
    const cx = E.cx, de = E.abertos[0] ? E.abertos[0].data : null;
    let h = '<section class="card"><div class="card-head"><h2>Caixa de obra</h2><span class="small muted">fundo de ' + fmt0(cx.fundo) + '</span></div>' +
      '<div class="kpis">' + kpi(E.saldo >= 0 ? 'Dinheiro da empresa com você' : 'A empresa te deve', fmt(Math.abs(E.saldo)), 'saldo anterior ' + fmt(E.saldoAnt) + ' + depósito ' + fmt(E.deposito), E.saldo < 0 ? 'neg' : '') +
      kpi('Gasto neste caixa', fmt(E.total), E.abertos.length + ' gasto(s)' + (de ? ' desde ' + dBRano(de) : '')) +
      kpi('Sem foto da nota', String(E.semFoto), E.semFoto ? 'tire a foto antes de fechar' : 'tudo com foto', E.semFoto ? 'neg' : 'pos') + '</div>' +
      '<div class="btns"><button class="btn pri sm" data-act="cxgasto">+ Gasto do caixa</button><button class="btn sm" data-act="cxrepo">Registrar reposição</button><button class="btn sm" data-act="cxfechar">Fechar caixa</button></div></section>';
    h += '<section class="card"><h2>Gastos deste caixa</h2>' + (E.abertos.length ? '<div class="list">' + E.abertos.map(itemCaixa).join('') + '</div>' : '<p class="empty">Nenhum gasto ainda. Lance com a categoria <b>CAIXA DE OBRA</b>.</p>') + '</section>';
    if (E.abertos.length) h += '<section class="card"><h2>Por obra</h2><div class="list">' + porObra(E.abertos).map(([o, v]) => '<div class="item" style="cursor:default"><div class="t">' + esc(o) + '</div><div class="m">' + (codigoObra(o) ? 'código ' + esc(codigoObra(o)) : '<span class="pill warn">sem código</span>') + '</div><div class="v">' + fmt(v) + '</div></div>').join('') + '</div></section>';
    if (E.reps.length) h += '<section class="card"><h2>Reposições recebidas</h2><div class="list">' + E.reps.map(itemMov).join('') + '</div></section>';
    const fs = (cx.fechamentos || []).slice().reverse();
    if (fs.length) h += '<section class="card"><h2>Caixas fechados</h2><div class="list">' + fs.map(f => '<div class="item" style="cursor:default"><div class="t">' + esc(nomeCaixa(f)) + '</div><div class="m">' + dBRano(f.de) + ' a ' + dBRano(f.ate) + ' · ' + f.itens.length + ' gastos · fechado ' + dBRano(f.data) + '</div><div class="v">' + fmt(f.total) + '</div>' +
      '<div class="btns" style="grid-column:1/3"><button class="btn sm" data-act="cxxlsx" data-f="' + esc(f.id) + '">Planilha</button><button class="btn sm" data-act="cxpdf" data-f="' + esc(f.id) + '">PDF das notas</button></div></div>').join('') + '</div></section>';
    h += '<section class="card"><details><summary>Dados do caixa e códigos das obras</summary><form id="fcx" style="display:flex;flex-direction:column;gap:10px;margin-top:10px">' +
      '<label class="f">Nome<input name="nome" value="' + esc(cx.nome || '') + '"></label><div class="row"><label class="f">Função<input name="funcao" value="' + esc(cx.funcao || '') + '"></label><label class="f">Empreendimento<input name="empreendimento" value="' + esc(cx.empreendimento || '') + '"></label></div>' +
      '<div class="row"><label class="f">Valor do fundo<input name="fundo" inputmode="decimal" value="' + esc(String(cx.fundo).replace('.', ',')) + '"></label><label class="f">Cidade (no rodapé)<input name="cidade" value="' + esc(cx.cidade || 'FORTALEZA') + '"></label></div>' +
      '<div class="tbl-wrap"><table><thead><tr><th>Obra</th><th>Código</th><th></th></tr></thead><tbody>' + (cx.obras || []).map(o => linhaObra(o)).join('') + '</tbody></table></div><template>' + linhaObra({}) + '</template>' +
      '<div class="btns"><button class="btn sm" type="button" data-act="cxaddobra">+ Obra</button><button class="btn sm pri" type="submit">Salvar</button></div></form></details></section>';
    main.innerHTML = h;
    const f = document.getElementById('fcx');
    f.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (!b) return; e.stopPropagation(); if (b.dataset.act === 'cxaddobra') f.querySelector('tbody').appendChild(f.querySelector('template').content.cloneNode(true)); if (b.dataset.act === 'rmlinha') b.closest('tr').remove(); });
    f.addEventListener('submit', e => {
      e.preventDefault(); const F = f.elements;
      Object.assign(cx, { nome: F.nome.value.trim().toUpperCase(), funcao: F.funcao.value.trim().toUpperCase(), empreendimento: F.empreendimento.value.trim().toUpperCase(), cidade: F.cidade.value.trim().toUpperCase() || 'FORTALEZA', fundo: r2(parseValor(F.fundo.value) || 0) });
      cx.obras = [...f.querySelectorAll('tbody tr')].map(tr => ({ nome: tr.querySelector('[data-f=nome]').value.trim().toUpperCase(), codigo: tr.querySelector('[data-f=codigo]').value.trim() })).filter(o => o.nome);
      guardar(salvarConfig, 'Caixa salvo');
    });
  }
  const linhaObra = o => '<tr><td><input data-f="nome" value="' + esc(o.nome || '') + '"></td><td><input data-f="codigo" value="' + esc(o.codigo || '') + '" style="min-width:70px"></td><td><button class="btn sm" type="button" data-act="rmlinha" aria-label="Remover">×</button></td></tr>';
  function itemCaixa(i) {
    return '<div class="item" data-act="cxitem" data-ref="' + i.ref + '" data-id="' + esc(i.id) + '"><div class="t">' + esc(i.desc || 'Sem descrição') + '</div><div class="m">' + [dBRano(i.data), i.fornecedor, i.obra, i.doc, i.como].filter(Boolean).map(esc).join(' · ') +
      (i.foto ? ' <span class="pill good">foto</span>' : ' <span class="pill warn">sem foto</span>') + '</div><div class="v">' + fmt(i.valor) + '</div></div>';
  }
  const nomeCaixa = f => 'Caixa de obra - ' + MES[+f.ate.slice(5, 7) - 1] + ' ' + f.ate.slice(0, 4);
  const sugestoesCaixa = campo => [...new Set(caixaItens().map(i => i[campo]).filter(Boolean))].sort();

  // campos do caixa dentro do formulário de lançar
  function camposCaixaHTML(c) {
    c = c || {}; const cx = S.config.caixa;
    if (!cx) return '<div class="hint" data-s="caixa">Para guardar obra, fornecedor e foto, configure o caixa na aba <b>Caixa</b>.</div>';
    const chip = (g, v, on) => '<button type="button" class="chip" data-g="' + g + '" data-v="' + esc(v) + '" aria-pressed="' + on + '">' + esc(v) + '</button>';
    const obras = [...new Set((cx.obras || []).map(o => o.nome).concat(c.obra ? [c.obra] : []))];
    return '<div data-s="caixa" style="display:flex;flex-direction:column;gap:12px;border-left:3px solid var(--accent);padding-left:10px">' +
      '<input type="hidden" name="doc" value="' + esc(c.doc || 'CUPOM') + '"><input type="hidden" name="obra" value="' + esc(c.obra || (obras[0] || '')) + '">' +
      '<label class="f">Fornecedor<input name="fornecedor" list="dl-forn" value="' + esc(c.fornecedor || '') + '" placeholder="ex.: SUPER AÇO"></label><datalist id="dl-forn">' + sugestoesCaixa('fornecedor').map(v => '<option value="' + esc(v) + '">').join('') + '</datalist>' +
      '<div class="f"><span class="small" style="font-weight:600;color:var(--ink-2)">Documento</span><div class="chips">' + DOCS.map(d => chip('doc', d, d === (c.doc || 'CUPOM'))).join('') + '</div></div>' +
      '<div class="f"><span class="small" style="font-weight:600;color:var(--ink-2)">Obra</span><div class="chips">' + obras.map(o => chip('obra', o, o === (c.obra || obras[0]))).join('') + '</div></div>' +
      '<label class="f">Foto da nota' + (c.foto ? ' (já tem; escolha outra para trocar)' : '') + '<input name="foto" type="file" accept="image/*" capture="environment" style="font-size:14px"></label></div>';
  }
  async function caixaDoForm(F, orig, itemId) {
    const c = Object.assign({}, orig || {}, { fornecedor: F.fornecedor.value.trim().toUpperCase(), doc: F.doc.value, obra: F.obra.value });
    const file = F.foto.files && F.foto.files[0];
    if (file) {
      try { c.foto = await enviarFoto(file, itemId); if (orig && orig.foto) FOTOS.del(orig.foto).catch(() => {}); }
      catch (e) { console.error(e); toast('A foto não subiu (' + (e.message || 'internet') + '). O gasto foi salvo; adicione a foto depois na aba Caixa.', 6000); }
    }
    if (!c.foto) c.foto = null;
    return c;
  }

  // editar os dados de caixa de um gasto (descrição, fornecedor, documento, obra, foto)
  async function dialogoCaixaItem(ref, id) {
    const o = ref === 'l' ? S.lancs.get(id) : S.movs.get(id); if (!o || !o.caixa) return;
    const fechado = !!o.caixa.fech;
    const d = dialogo('<div class="card-head"><h2>Gasto do caixa</h2><button class="btn sm" data-x>Fechar</button></div>' +
      '<p class="small muted" style="margin:0">' + dBRano(o.data) + ' · <b class="num">' + fmt(ref === 'l' ? (+o.valor || 0) * Math.max(1, +o.parcelas || 1) : Math.abs(o.valor)) + '</b>' + (fechado ? ' · já entregue num caixa fechado' : '') + '. Valor e data: edite em Lançar.</p>' +
      '<div data-fotoprev class="small muted">' + (o.caixa.foto ? 'Carregando foto…' : 'Sem foto.') + '</div>' +
      '<form autocomplete="off"><div style="display:flex;flex-direction:column;gap:12px"><label class="f">Descrição (como vai na planilha)<input name="desc" value="' + esc(o.desc || '') + '"></label>' + camposCaixaHTML(o.caixa) +
      '<div class="btns"><button class="btn pri" type="submit" style="flex:1">Salvar</button>' + (kindDe(o) === 'caixaimport' && !fechado ? '<button class="btn bad" type="button" data-del>Apagar</button>' : '') + '</div></div></form>');
    d.querySelector('[data-x]').onclick = () => d.close();
    if (o.caixa.foto) FOTOS.url(o.caixa.foto).then(u => { const p = d.querySelector('[data-fotoprev]'); if (p && u) p.innerHTML = '<a href="' + esc(u) + '" target="_blank" rel="noopener"><img src="' + esc(u) + '" alt="Foto da nota" style="max-width:100%;max-height:260px;border-radius:10px;display:block"></a>'; }).catch(() => { const p = d.querySelector('[data-fotoprev]'); if (p) p.textContent = 'Não consegui abrir a foto agora.'; });
    const form = d.querySelector('form');
    form.addEventListener('click', e => { const b = e.target.closest('[data-g]'); if (!b) return; form.elements[b.dataset.g].value = b.dataset.v; form.querySelectorAll('[data-g="' + b.dataset.g + '"]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); });
    form.addEventListener('submit', async e => {
      e.preventDefault(); const F = form.elements; const bt = form.querySelector('[type=submit]'); bt.disabled = true;
      const n = Object.assign({}, o, { desc: F.desc.value.trim().toUpperCase(), caixa: await caixaDoForm(F, o.caixa, o.id) });
      const ok = await guardar(() => ref === 'l' ? salvarLancs([n]) : salvarMov(n), 'Gasto do caixa salvo');
      bt.disabled = false; if (ok) d.close();
    });
    const del = d.querySelector('[data-del]');
    if (del) botaoApagar(del, async () => { if (await guardar(async () => { await DB.del([id]); S.movs.delete(id); if (o.caixa.foto) FOTOS.del(o.caixa.foto).catch(() => {}); }, 'Apagado')) d.close(); });
  }

  function dialogoReposicao() {
    const E = caixaEstado(); const sug = E.ult && !E.reps.length ? E.ult.total : '';
    const d = dialogo('<div class="card-head"><h2>Reposição do caixa</h2><button class="btn sm" data-x>Fechar</button></div>' +
      '<p class="small muted" style="margin:0">O depósito que a empresa fez na sua conta para repor o fundo. Entra no banco, mas não conta como ganho: só devolve o caixa para ' + fmt0(E.cx.fundo) + '.</p>' +
      '<form autocomplete="off"><div style="display:flex;flex-direction:column;gap:10px"><label class="f">Valor<input name="valor" class="valor-in" inputmode="decimal" value="' + esc(sug ? String(sug).replace('.', ',') : '') + '" placeholder="0,00"></label>' +
      '<label class="f">Data em que caiu na conta<input name="data" type="date" value="' + hojeISO() + '"></label><button class="btn pri" type="submit">Registrar</button></div></form>');
    d.querySelector('[data-x]').onclick = () => d.close();
    d.querySelector('form').addEventListener('submit', async e => {
      e.preventDefault(); const v = parseValor(e.target.elements.valor.value);
      if (!isFinite(v) || v <= 0) { toast('Digite o valor.'); return; }
      const m = { id: novoId('m'), kind: 'reposicao', bolso: 'conta', valor: r2(v), data: e.target.elements.data.value || hojeISO(), criadoEm: agoraISO() };
      if (await guardar(() => salvarMov(m), 'Reposição registrada')) d.close();
    });
  }

  function dialogoFechar() {
    const E = caixaEstado();
    if (!E.abertos.length) { toast('Não há gastos neste caixa.'); return; }
    const de = E.abertos[0].data, ate = E.abertos[E.abertos.length - 1].data, fim = r2(E.saldoAnt + E.deposito - E.total);
    const semObra = E.abertos.filter(i => !i.obra).length, semDesc = E.abertos.filter(i => !i.desc).length;
    const d = dialogo('<div class="card-head"><h2>Fechar caixa</h2><button class="btn sm" data-x>Fechar</button></div>' +
      '<div class="kpis">' + kpi('Período', dBRano(de) + ' a ' + dBRano(ate)) + kpi('Saldo anterior', fmt(E.saldoAnt)) + kpi('Depósito empresa', fmt(E.deposito)) + kpi('Total dos pagamentos', fmt(E.total), E.abertos.length + ' gastos') + kpi('Saldo final', fmt(fim), '', fim < 0 ? 'neg' : '') + '</div>' +
      (E.semFoto || semObra || semDesc ? '<div class="verdict warn"><span>' + [E.semFoto ? E.semFoto + ' sem foto' : '', semObra ? semObra + ' sem obra' : '', semDesc ? semDesc + ' sem descrição' : ''].filter(Boolean).join(' · ') + '. Dá para fechar assim, mas confira antes.</span></div>' : '') +
      '<form><div style="display:flex;flex-direction:column;gap:10px"><label class="f">Data do relatório<input name="data" type="date" value="' + hojeISO() + '"></label>' +
      '<p class="small muted" style="margin:0">Fechar marca esses gastos como entregues e baixa a planilha no modelo da empresa e o PDF com as notas. Os próximos gastos começam um caixa novo.</p>' +
      '<button class="btn pri" type="submit">Fechar e baixar os arquivos</button></div></form>');
    d.querySelector('[data-x]').onclick = () => d.close();
    d.querySelector('form').addEventListener('submit', async e => {
      e.preventDefault(); const bt = e.target.querySelector('[type=submit]'); bt.disabled = true; bt.textContent = 'Fechando…';
      const cx = E.cx, id = novoId('f');
      const f = { id, data: e.target.elements.data.value || hojeISO(), de, ate, saldoAnterior: E.saldoAnt, deposito: E.deposito, depositoData: E.reps.length ? E.reps[E.reps.length - 1].data : null, total: E.total, saldoFinal: fim, fundo: cx.fundo,
        itens: E.abertos.map(i => ({ ref: i.ref, id: i.id, data: i.data, desc: i.desc, fornecedor: i.fornecedor, doc: i.doc, obra: i.obra, valor: i.valor, foto: i.foto })) };
      const lancs = [], movs = [];
      E.abertos.forEach(i => { const n = Object.assign({}, i.o, { caixa: Object.assign({}, i.o.caixa, { fech: id }) }); (i.ref === 'l' ? lancs : movs).push(n); });
      E.reps.forEach(m => movs.push(Object.assign({}, m, { fech: id })));
      const depAntes = cx.depositoInicial; cx.fechamentos = (cx.fechamentos || []).concat([f]); cx.depositoInicial = 0;
      const ok = await guardar(async () => {
        await DB.put(movs.map(m => ({ id: m.id, tipo: 'mov', dados: semId(m) })));
        if (lancs.length) await salvarLancs(lancs);
        movs.forEach(m => S.movs.set(m.id, m));
        await salvarConfig();
      }, 'Caixa fechado. Baixando os arquivos…');
      if (!ok) { cx.fechamentos.pop(); cx.depositoInicial = depAntes; bt.disabled = false; bt.textContent = 'Fechar e baixar os arquivos'; return; }
      d.close();
      try { await gerarPlanilha(f); await gerarPDF(f); } catch (err) { console.error(err); toast('Caixa fechado, mas os arquivos não saíram: ' + err.message + '. Baixe de novo em "Caixas fechados".', 7000); }
    });
  }

  // planilha no mesmo modelo da empresa (Relatório de pequenas despesas)
  async function gerarPlanilha(f) {
    await carregarScript(LIB_XLSX);
    const cx = S.config.caixa, wb = new window.ExcelJS.Workbook();
    const mes = MESES_LONGO[+f.ate.slice(5, 7) - 1];
    const ws = wb.addWorksheet(mes, { views: [{ showGridLines: false }], pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.25, right: 0.25, top: 0.75, bottom: 0.75, header: 0.3, footer: 0.3 } } });
    [21.14, 101.57, 52.29, 26.14, 39.14, 29, 26.14, 10.29].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
    const fonte = b => ({ name: 'Arial', size: 16, bold: !!b });
    const borda = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
    const MOEDA = '_-"R$"\\ * #,##0.00_-;\\-"R$"\\ * #,##0.00_-;_-"R$"\\ * "-"??_-;_-@_-';
    const COR = { azul: 'FFD9E1F2', verde: 'FFE2EFDA', laranja: 'FFFCE4D6', amarelo: 'FFFFF2CC' };
    const cel = (ref, v, o) => {
      o = o || {}; const c = ws.getCell(ref); if (v !== undefined && v !== null) c.value = v;
      c.font = fonte(o.b); c.alignment = { vertical: 'middle', horizontal: o.h, wrapText: !!o.w };
      if (o.borda !== false) c.border = borda; if (o.fmt) c.numFmt = o.fmt; if (o.cor) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COR[o.cor] } };
      return c;
    };
    const dataXL = iso => iso ? new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10))) : null;
    ws.mergeCells('A1:G1'); cel('A1', 'RELATÓRIO DE PEQUENAS DESPESAS ', { b: 1, h: 'center' });
    ws.mergeCells('A2:C2'); cel('A2', 'DADOS PESSOAIS', { b: 1, h: 'left' });
    ws.mergeCells('D2:E5'); cel('D2', '');
    ws.mergeCells('F2:G3'); cel('F2', 'PERÍODO:', { b: 1, h: 'center', w: 1 });
    ws.mergeCells('A3:B3'); cel('A3', 'NOME: ' + (cx.nome || '')); cel('C3', '');
    ws.mergeCells('A4:B4'); cel('A4', 'FUNÇÃO: ' + (cx.funcao || '')); cel('C4', '');
    ws.mergeCells('A5:B5'); cel('A5', 'EMPREENDIMENTO: ' + (cx.empreendimento || '')); cel('C5', '');
    cel('F4', 'De:'); cel('G4', dataXL(f.de), { h: 'center', fmt: 'dd/mm/yy' });
    cel('F5', 'À:'); cel('G5', dataXL(f.ate), { h: 'center', fmt: 'dd/mm/yy' });
    ['DATA', 'DESCRIÇÃO', 'FORNECEDOR', 'TIPO DOC.', 'OBRA', 'ENTRADA/SAÍDA', 'ACUMULADO'].forEach((t, i) => cel(String.fromCharCode(65 + i) + '7', t, { b: 1, h: 'center' }));
    ws.mergeCells('A8:E8'); cel('A8', '', { cor: 'azul' }); cel('F8', 'SALDO ANTERIOR', { b: 1, h: 'center', cor: 'azul' }); cel('G8', f.saldoAnterior, { b: 1, fmt: MOEDA, cor: 'azul' });
    cel('A9', dataXL(f.depositoData), { b: 1, h: 'center', fmt: 'dd/mm/yy', cor: 'verde' }); ws.mergeCells('B9:E9'); cel('B9', 'DEPOSITO EMPRESA', { b: 1, h: 'center', cor: 'verde' });
    cel('F9', f.deposito, { b: 1, fmt: MOEDA, cor: 'verde' }); cel('G9', { formula: 'SUM(F9+G8)' }, { b: 1, fmt: MOEDA, cor: 'verde' });
    const n = Math.max(21, f.itens.length), r0 = 10, rN = r0 + n - 1;
    for (let k = 0; k < n; k++) {
      const r = r0 + k, it = f.itens[k];
      cel('A' + r, it ? dataXL(it.data) : null, { h: 'center', w: 1, fmt: 'dd/mm/yy' });
      cel('B' + r, it ? (it.desc || '').toUpperCase() : null, { w: 1 }); cel('C' + r, it ? it.fornecedor : null, { w: 1 });
      cel('D' + r, it ? it.doc : null, { h: 'center', w: 1 }); cel('E' + r, it ? it.obra : null, { h: 'left', w: 1 });
      cel('F' + r, it ? it.valor : null, { b: 1, w: 1, fmt: MOEDA }); cel('G' + r, { formula: 'G' + (r - 1) + '-F' + r }, { b: 1, w: 1, fmt: MOEDA });
      if (it && ((it.desc || '').length > 55 || (it.fornecedor || '').length > 28)) ws.getRow(r).height = 40.9;
    }
    const rT = rN + 1;
    ws.mergeCells('A' + rT + ':E' + rT); cel('A' + rT, 'TOTAL DOS PAGAMENTOS ', { b: 1, h: 'center', cor: 'laranja' });
    cel('F' + rT, { formula: 'SUM(F' + r0 + ':F' + rN + ')' }, { b: 1, fmt: MOEDA, cor: 'laranja' }); cel('G' + rT, { formula: 'G' + rN }, { b: 1, fmt: MOEDA });
    const rI = rT + 2, rG = rI + 1, rS = rI + 2;
    ws.mergeCells('D' + rI + ':E' + rI); cel('D' + rI, 'VALOR CAIXA INICIAL'); cel('F' + rI, f.fundo, { fmt: MOEDA, cor: 'amarelo' });
    const dr = f.data; cel('B' + rG, (cx.cidade || 'FORTALEZA') + ', ' + dr.slice(8, 10) + ' DE ' + MESES_LONGO[+dr.slice(5, 7) - 1] + ' ' + dr.slice(0, 4), { b: 1, h: 'center', borda: false });
    ws.mergeCells('D' + rG + ':E' + rG); cel('D' + rG, 'VALOR GASTO TOTAL'); cel('F' + rG, { formula: 'SUM(F' + r0 + ':F' + rN + ')' }, { fmt: MOEDA, cor: 'amarelo' });
    ws.mergeCells('D' + rS + ':E' + rS); cel('D' + rS, 'SALDO'); cel('F' + rS, { formula: 'F' + rI + '-F' + rG }, { fmt: MOEDA, cor: 'verde' });
    porObra(f.itens).forEach(([obra], k) => {
      const r = rS + k, cod = codigoObra(obra);
      const A = ws.getCell('A' + r); A.value = cod && !isNaN(+cod) ? +cod : (cod || null); A.font = fonte(); A.border = { left: { style: 'thin' } };
      const B = ws.getCell('B' + r); B.value = obra; B.font = fonte();
      const Cc = ws.getCell('C' + r); Cc.value = { formula: 'SUMIF(E' + r0 + ':E' + rN + ',"' + obra.replace(/"/g, '""') + '",F' + r0 + ':F' + rN + ')' }; Cc.font = fonte(); Cc.numFmt = MOEDA;
    });
    ws.pageSetup.printArea = 'A1:G' + Math.max(rS + porObra(f.itens).length, rS + 1);
    baixar(new Blob([await wb.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), nomeCaixa(f) + '.xlsx');
  }

  // PDF com a lista e a foto de cada nota, na ordem da planilha
  async function gerarPDF(f) {
    await carregarScript(LIB_PDF);
    const { jsPDF } = window.jspdf; const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const W = 210, H = 297, M = 12;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.text(nomeCaixa(f) + ' — notas', M, 18);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
    doc.text('Período ' + dBRano(f.de) + ' a ' + dBRano(f.ate) + ' · total ' + fmt(f.total) + ' · ' + f.itens.length + ' gastos', M, 25);
    let y = 34;
    f.itens.forEach((it, k) => {
      if (y > H - 15) { doc.addPage(); y = 18; }
      const linha = (k + 1) + '. ' + dBRano(it.data) + ' · ' + (it.desc || '').toUpperCase() + ' · ' + (it.fornecedor || '') + ' · ' + (it.obra || '') + ' · ' + fmt(it.valor) + (it.foto ? '' : '  (SEM FOTO)');
      const ls = doc.splitTextToSize(linha, W - 2 * M); doc.text(ls, M, y); y += ls.length * 5 + 1;
    });
    for (let k = 0; k < f.itens.length; k++) {
      const it = f.itens[k]; if (!it.foto) continue;
      let src; try { src = await FOTOS.url(it.foto); } catch (e) { continue; }
      const img = await new Promise(res => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
      if (!img) continue;
      doc.addPage(); doc.setFont('helvetica', 'bold'); doc.setFontSize(11);
      doc.text(doc.splitTextToSize((k + 1) + '. ' + dBRano(it.data) + ' · ' + (it.desc || '').toUpperCase() + ' · ' + fmt(it.valor), W - 2 * M), M, 14);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.text((it.fornecedor || '') + ' · ' + (it.doc || '') + ' · ' + (it.obra || ''), M, 24);
      const cv = document.createElement('canvas'); cv.width = img.naturalWidth; cv.height = img.naturalHeight; cv.getContext('2d').drawImage(img, 0, 0);
      const maxW = W - 2 * M, maxH = H - 30 - M, k2 = Math.min(maxW / img.naturalWidth, maxH / img.naturalHeight);
      doc.addImage(cv.toDataURL('image/jpeg', 0.8), 'JPEG', M, 30, img.naturalWidth * k2, img.naturalHeight * k2);
    }
    baixar(doc.output('blob'), nomeCaixa(f) + ' - notas.pdf');
  }

  // primeiro uso: lê a planilha de caixa (.xlsx) e traz dados, saldo, depósito, gastos em aberto e códigos das obras
  async function importarCaixa(e) {
    const file = e.target.files[0]; if (!file) return;
    try {
      toast('Lendo a planilha…'); await carregarScript(LIB_XLSX);
      const wb = new window.ExcelJS.Workbook(); await wb.xlsx.load(await file.arrayBuffer());
      const val = c => { let v = c.value; if (v && typeof v === 'object') { if (v.richText) v = v.richText.map(t => t.text).join(''); else if ('result' in v) v = v.result; else if (v.text) v = v.text; } return v; };
      const txt = c => { const v = val(c); return v == null ? '' : (v instanceof Date ? '' : String(v)).trim(); };
      const iso = v => v instanceof Date ? v.getUTCFullYear() + '-' + pad(v.getUTCMonth() + 1) + '-' + pad(v.getUTCDate()) : null;
      const ws = wb.worksheets[0];
      const tira = (s, p) => s.replace(new RegExp('^' + p + ':?\\s*', 'i'), '').trim();
      const info = { nome: tira(txt(ws.getCell('A3')), 'NOME'), funcao: tira(txt(ws.getCell('A4')), 'FUNÇÃO'), empreendimento: tira(txt(ws.getCell('A5')), 'EMPREENDIMENTO'), saldoInicial: r2(+val(ws.getCell('G8')) || 0), depositoInicial: r2(+val(ws.getCell('F9')) || 0), fundo: 0, cidade: 'FORTALEZA' };
      const gastos = [];
      for (let r = 10; r < 200; r++) {
        if (/TOTAL DOS PAGAMENTOS/i.test(txt(ws.getCell('A' + r)))) break;
        const d = iso(val(ws.getCell('A' + r))), v = +val(ws.getCell('F' + r));
        if (d && v > 0) gastos.push({ data: d, desc: txt(ws.getCell('B' + r)).toUpperCase(), fornecedor: txt(ws.getCell('C' + r)).toUpperCase(), doc: txt(ws.getCell('D' + r)).toUpperCase(), obra: txt(ws.getCell('E' + r)).toUpperCase(), valor: r2(v) });
      }
      const obras = {};
      wb.worksheets.forEach(w => {
        let rodape = false;
        w.eachRow((row, r) => {
          const a = val(row.getCell(1)), b = txt(row.getCell(2)), d = txt(row.getCell(4)), e5 = txt(row.getCell(5));
          if (/VALOR CAIXA INICIAL/i.test(d)) { rodape = true; if (!info.fundo) info.fundo = r2(+val(row.getCell(6)) || 0); }
          if (!rodape && r >= 10 && e5 && iso(val(row.getCell(1)))) { const k = e5.toUpperCase(); if (!(k in obras)) obras[k] = ''; }
          if (rodape && b && (typeof a === 'number' || /^\d+$/.test(String(a || '')))) { const k = b.toUpperCase(); if (!obras[k]) obras[k] = String(a); }
          const m = /^([A-ZÀ-Ú ]+),\s*\d/i.exec(b); if (m && rodape) info.cidade = m[1].trim().toUpperCase();
        });
      });
      if (!info.fundo) info.fundo = 800;
      const lista = Object.entries(obras).map(([nome, codigo]) => ({ nome, codigo })).sort((a, b) => (b.codigo ? 1 : 0) - (a.codigo ? 1 : 0) || a.nome.localeCompare(b.nome));
      const tot = r2(gastos.reduce((a, g) => a + g.valor, 0));
      const d = dialogo('<div class="card-head"><h2>Conferir a importação</h2><button class="btn sm" data-x>Fechar</button></div>' +
        '<div class="kpis">' + kpi('Fundo', fmt(info.fundo)) + kpi('Saldo anterior', fmt(info.saldoInicial)) + kpi('Depósito empresa', fmt(info.depositoInicial)) + kpi('Gastos em aberto', fmt(tot), gastos.length + ' gasto(s) da aba ' + ws.name) + kpi('Caixa da empresa com você', fmt(r2(info.saldoInicial + info.depositoInicial - tot))) + '</div>' +
        '<p class="small" style="margin:0">' + esc(info.nome) + ' · ' + esc(info.funcao) + ' · ' + esc(info.empreendimento) + '</p>' +
        '<p class="small muted" style="margin:0">' + lista.length + ' obras (' + lista.filter(o => o.codigo).length + ' com código). Os gastos importados não mexem no banco nem na carteira: só entram no caixa.</p>' +
        '<button class="btn pri" data-ok>Confirmar e começar</button>');
      d.querySelector('[data-x]').onclick = () => d.close();
      d.querySelector('[data-ok]').onclick = async () => {
        S.config.caixa = Object.assign(info, { obras: lista, fechamentos: [] });
        if (!S.config.categorias.some(c => c.nome === CAT_CAIXA)) S.config.categorias.push({ nome: CAT_CAIXA, grupo: 'Trabalho (reembolsa)', reembolsavel: true });
        const movs = gastos.map(g => ({ id: novoId('m'), kind: 'caixaimport', bolso: 'conta', valor: -g.valor, data: g.data, desc: g.desc, categoria: CAT_CAIXA, criadoEm: agoraISO(), caixa: { fornecedor: g.fornecedor, doc: g.doc, obra: g.obra, foto: null } }));
        if (await guardar(async () => { await salvarConfig(); if (movs.length) { await DB.put(movs.map(m => ({ id: m.id, tipo: 'mov', dados: semId(m) }))); movs.forEach(m => S.movs.set(m.id, m)); } }, 'Caixa pronto')) d.close();
      };
    } catch (err) { console.error(err); toast('Não consegui ler a planilha: ' + (err.message || err), 6000); }
  }

  /* ---------- AJUSTES ---------- */
  const LISTAS = {
    receitas: { t: 'Receitas mensais', d: 'Caem todo mês no mesmo dia.', campos: [['nome', 'Descrição', 'text'], ['dia', 'Dia', 'number'], ['valor', 'Valor', 'money']] },
    semanais: { t: 'Receitas semanais', d: 'Ex.: Uber. Use a média por semana.', campos: [['nome', 'Descrição', 'text'], ['diaSemana', 'Dia', 'semana'], ['valor', 'Média/semana', 'money']] },
    contas: { t: 'Contas fixas (fora do cartão)', d: '“Paga até” = último mês pago. Última parcela vazia = sem fim.', campos: [['nome', 'Conta', 'text'], ['dia', 'Vence dia', 'number'], ['valor', 'Valor', 'money'], ['ultima', 'Última parcela', 'month'], ['pagaAte', 'Paga até', 'month']] },
    cartoes: { t: 'Cartões', d: 'Fechamento e vencimento conforme o app do banco.', campos: [['nome', 'Cartão', 'text'], ['fech', 'Fecha dia', 'number'], ['venc', 'Vence dia', 'number'], ['pagaAte', 'Fatura paga até', 'month']], renomeia: 'cartao' },
    pessoas: { t: 'Pessoas que usam seus cartões', d: 'Dia em que costumam devolver e até qual fatura já acertaram.', campos: [['nome', 'Pessoa', 'text'], ['dia', 'Devolve dia', 'number'], ['devolveuAte', 'Acertou até', 'month']], renomeia: 'pessoa' },
    categorias: { t: 'Categorias', d: 'Grupo serve para o resumo de gastos. Reembolsável = não entra nos seus gastos (ex.: caixa de obra). Limite/mês = teto de gasto da categoria (vazio ou 0 = sem limite); acompanhe na aba Gastos.', campos: [['nome', 'Categoria', 'text'], ['grupo', 'Grupo', 'text'], ['reembolsavel', 'Reembolsável', 'check'], ['limite', 'Limite/mês', 'money']], renomeia: 'categoria' }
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
    if (a === 'saldo') dialogoConferir('conta');
    else if (a === 'carteira') dialogoConferir('dinheiro');
    else if (a === 'mes') dialogoMes(t.dataset.m);
    else if (a === 'fatmes') { S.ui.fatMes = t.dataset.m; render(); }
    else if (a === 'socartao') { S.ui.soCartao = t.dataset.v === 'true'; render(); }
    else if (a === 'desfazer') desfazerAcerto(t.dataset.p);
    else if (a === 'editar') editarLanc(t.dataset.id);
    else if (a === 'editarmov') editarMov(t.dataset.id);
    else if (a === 'pagar' || a === 'despagar') { const c = cartaoPor(t.dataset.c); c.pagaAte = a === 'pagar' ? t.dataset.m : addM(t.dataset.m, -1); guardar(salvarConfig, a === 'pagar' ? 'Fatura marcada como paga' : 'Desmarcada'); }
    else if (a === 'recebi') dialogoRecebi(t.dataset.p);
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
    else if (a === 'cxzero') { S.config.caixa = { nome: '', funcao: '', empreendimento: '', cidade: 'FORTALEZA', fundo: 800, saldoInicial: 0, depositoInicial: 0, obras: [], fechamentos: [] }; if (!cfg.categorias.some(c => c.nome === CAT_CAIXA)) cfg.categorias.push({ nome: CAT_CAIXA, grupo: 'Trabalho (reembolsa)', reembolsavel: true }); guardar(salvarConfig, 'Caixa criado. Preencha seus dados embaixo.'); }
    else if (a === 'cxgasto') { S.ui.modo = 'gastei'; S.ui.catCaixa = true; S.tab = 'lancar'; render(); window.scrollTo(0, 0); }
    else if (a === 'cxrepo') dialogoReposicao();
    else if (a === 'sugerirlim') dialogoLimites();
    else if (a === 'fechmes') dialogoFechamento(t.dataset.m);
    else if (a === 'fechant') fecharAnteriores();
    else if (a === 'cxfechar') dialogoFechar();
    else if (a === 'cxitem') dialogoCaixaItem(t.dataset.ref, t.dataset.id);
    else if (a === 'cxxlsx' || a === 'cxpdf') { const f = (cfg.caixa.fechamentos || []).find(x => x.id === t.dataset.f); if (f) (a === 'cxxlsx' ? gerarPlanilha(f) : gerarPDF(f)).catch(err => toast('Não gerou: ' + err.message, 6000)); }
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
      carregarTaxas().then(m => { if (m) render(); }).catch(() => {});
    } catch (e) {
      console.error(e);
      app.innerHTML = '<div class="center"><section class="card login"><h2>Não carregou</h2><p class="muted">' + esc(e.message || e) + '</p><button class="btn pri" onclick="location.reload()">Tentar de novo</button></section></div>';
    }
  }
  if (!LOCAL) {
    if (!window.supabase) { app.innerHTML = '<div class="center"><p>Sem internet para carregar o app. Tente de novo.</p></div>'; return; }
    sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  }
  window.__fin = { S, calc: () => calc(), faturaCalc, invResumo, carregarTaxas, gastoPorCat, limitesDoMes, resumoMes };
  iniciar();
})();
