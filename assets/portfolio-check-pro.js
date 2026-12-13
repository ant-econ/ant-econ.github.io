/* 주식하는 개구리 계산기 — 포트폴리오 AI 진단 Pro 모듈
   스트레스 테스트 · 월 현금흐름 · 맞춤 인사이트 · 프리셋 비교/리밸런싱 · 6축 레이더 · 공유 카드(PNG)
   모두 브라우저에서만 계산합니다(서버·유료 API·키 없음). 입력 데이터는 data/portfolio-stocks.json, data/portfolio-risk.json */
(function () {
  'use strict';
  var C = window.PCCore;
  if (!C) return;
  var el = function (id) { return document.getElementById(id); };

  var D = { meta: null, stocks: [], risk: null, idx: {}, med: {} };
  var UI = { scn: 'us20', sp: -20, ks: -15.5, fx: 0, rt: 0, cmp: 'allw', mix: 30, undo: null, hideNames: false, bound: false };
  var RATE_OK = { bond: 1, cash: 1, reit: 1, gold: 1 };   // 금리 민감도를 신뢰할 수 있는 자산군(주식은 3년 표본에서 방향이 불안정해 제외)
  var AC_LABEL = { stock: '개별 주식', etf: '주식형 ETF', bond: '채권', cash: '현금성', gold: '금·원자재', reit: '리츠' };
  var CMP = [
    { id: 'sp500', name: 'S&P500 100%', sub: 'VOO', items: [['VOO', 100]] },
    { id: 'ndx', name: '나스닥100 100%', sub: 'QQQ', items: [['QQQ', 100]] },
    { id: 'allw', name: '올웨더형', sub: '주식30·장기채40·중기채15·금7.5·원자재7.5 (Dalio식 비율 예시)', items: [['VOO', 30], ['TLT', 40], ['IEF', 15], ['GLD', 7.5], ['DBC', 7.5]] },
    { id: '6040', name: '주식 60 : 채권 40', sub: 'VOO 60 · BND 40', items: [['VOO', 60], ['BND', 40]] },
    { id: 'kospi', name: '코스피200 100%', sub: 'KODEX 200', items: [['069500', 100]] },
    { id: 'div', name: '미국 배당 코어', sub: 'SCHD 50 · JEPI 25 · VIG 25', items: [['SCHD', 50], ['JEPI', 25], ['VIG', 25]] }
  ];

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function f1(v, d) { return (v == null || !isFinite(v)) ? '—' : Number(v).toFixed(d == null ? 1 : d); }
  function sg(v, d) { if (v == null || !isFinite(v)) return '—'; var n = Number(v).toFixed(d == null ? 1 : d); return (v > 0 ? '+' : (Number(n) === 0 ? '' : '−')) + (v > 0 ? n : n.replace('-', '')) + '%'; }
  function krw(v) {
    var a = Math.abs(v), s = v < 0 ? '−' : (v > 0 ? '+' : '');
    if (a >= 1e8) return s + (a / 1e8).toFixed(2).replace(/\.?0+$/, '') + '억원';
    if (a >= 1e4) return s + Math.round(a / 1e4).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '만원';
    return s + Math.round(a).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '원';
  }
  function krwPlain(v) { return krw(Math.abs(v)).replace(/^[+−]/, ''); }

  /* ---------- 데이터 ---------- */
  function init(d) {
    D.meta = d; D.stocks = d.stocks || []; D.med = {};
    var a = el('pcDisAsOf'), f = el('pcDisFx');
    if (a) a.textContent = d.asOf + (d.asOfKR && d.asOfUS && d.asOfKR !== d.asOfUS ? ' (국내 ' + d.asOfKR + ' · 미국 ' + d.asOfUS + ')' : '');
    if (f) f.textContent = (d.fx ? d.fx.USDKRW + '원 · ' + d.fx.asOf : '—');
    fetch('data/portfolio-risk.json', { cache: 'no-cache' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) {
        D.risk = j; D.idx = {};
        j.syms.forEach(function (s, i) { D.idx[s] = i; });
        C.rerun();
      })
      .catch(function () { D.risk = null; });
  }

  function median(a) {
    a = a.filter(function (v) { return v != null && isFinite(v); }).sort(function (x, y) { return x - y; });
    if (!a.length) return null;
    var m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }
  // 직접 입력 자산: 같은 자산군(·지역) 실제 수록 종목의 중앙값으로 민감도를 가정
  function medianLoad(ac, region) {
    var key = ac + '|' + region;
    if (D.med[key]) return D.med[key];
    var byAc = D.stocks.filter(function (s) { return s.ac === ac; });
    var sel = (ac === 'stock' || ac === 'etf' || ac === 'reit') ? byAc.filter(function (s) { return s.region === region; }) : byAc;
    if (sel.length < 3) sel = byAc;
    if (!sel.length) sel = D.stocks;
    var o = {};
    ['vol', 'bUS', 'bKR', 'bRate'].forEach(function (k) { o[k] = median(sel.map(function (s) { return s[k]; })); });
    D.med[key] = o;
    return o;
  }
  function paramsOf(h) {
    var ac = h.ac || 'stock', region = h.region || h.market || 'KR';
    var need = (h.vol == null || h.bUS == null);
    if (!h.custom && !need) {
      return { vol: h.vol, ret1y: h.ret1y, bUS: h.bUS, bKR: h.bKR, bRate: h.bRate || 0, fx: h.fx || 0, ac: ac, region: region, assumed: false };
    }
    var m = medianLoad(ac, region);
    return {
      vol: h.volIn || h.vol || m.vol || 30, ret1y: h.custom ? null : h.ret1y,
      bUS: h.bUS != null ? h.bUS : (m.bUS || 0), bKR: h.bKR != null ? h.bKR : (m.bKR || 0), bRate: h.bRate != null ? h.bRate : (m.bRate || 0),
      fx: h.fx != null ? h.fx : (region === 'US' ? 1 : 0), ac: ac, region: region, assumed: true
    };
  }
  function pairCorr(a, b, ha, hb, pa, pb) {
    var i = D.risk && !ha.custom ? D.idx[ha.code] : undefined, j = D.risk && !hb.custom ? D.idx[hb.code] : undefined;
    if (i != null && j != null) {
      if (i === j) return 1;
      if (i > j) { var t = i; i = j; j = t; }
      var v = D.risk.corrUpper[i][j - i - 1];
      if (v != null) return v / 100;
    }
    var A = pa.ac, B = pb.ac;
    if (A === 'cash' || B === 'cash') return 0;
    if (A === 'gold' || B === 'gold') return 0.05;
    var risky = { stock: 1, etf: 1, reit: 1 };
    if (risky[A] && risky[B]) return 0.55;
    if (A === 'bond' && B === 'bond') return 0.7;
    return 0.1;
  }

  /* ---------- 분석 ---------- */
  function scenarios() {
    var g = (D.meta && D.meta.factors && D.meta.factors.gKRonUS) || 0.7;
    var h = (D.meta && D.meta.factors && D.meta.factors.hUSonKR) || 0.2;
    var gfx = (D.meta && D.meta.factors && D.meta.factors.gFXonUS) || 0;
    return [
      { id: 'us20', ico: '🇺🇸', name: '미국 증시 −20%', desc: 'S&P500 급락 · 환율 고정, 코스피는 통계적 동조(−' + f1(Math.abs(g * 20)) + '%)만 반영', sp: -20, ks: -20 * g, fx: 0, rt: 0 },
      { id: 'ks15', ico: '🇰🇷', name: '코스피 −15%', desc: '국내 조정장 · 미국은 통계적 동조(−' + f1(Math.abs(h * 15)) + '%)만 반영', sp: -15 * h, ks: -15, fx: 0, rt: 0 },
      { id: 'fxup', ico: '💵', name: '원/달러 +10%', desc: '원화 약세(달러 강세) — 달러 자산 평가액 상승', sp: 0, ks: 0, fx: 10, rt: 0 },
      { id: 'fxdn', ico: '💴', name: '원/달러 −10%', desc: '원화 강세(달러 약세) — 달러 자산 환차손', sp: 0, ks: 0, fx: -10, rt: 0 },
      { id: 'rate', ico: '📈', name: '미국 금리 +1%p', desc: '미 10년물 금리 급등 — 채권·리츠·금 등 금리 민감 자산만 반영', sp: 0, ks: 0, fx: 0, rt: 1 },
      { id: 'crisis', ico: '⚠️', name: '복합 위기형', desc: '미국 −20% + 코스피·환율 동반 변동(최근 3년 통계, 원/달러 ' + sg(-20 * gfx) + ')', sp: -20, ks: -20 * g, fx: -20 * gfx, rt: 0 },
      { id: 'custom', ico: '🎛️', name: '내 시나리오', desc: '아래 슬라이더로 직접 설정', sp: UI.sp, ks: UI.ks, fx: UI.fx, rt: UI.rt, custom: true }
    ];
  }
  function impactOf(p, sc) {
    var local = p.bUS * sc.sp + p.bKR * sc.ks + (RATE_OK[p.ac] ? p.bRate * sc.rt : 0);
    local = Math.max(-100, local);
    return ((1 + local / 100) * (1 + (p.fx || 0) * sc.fx / 100) - 1) * 100;
  }
  function stressOf(r, sc) {
    var parts = r.sorted.map(function (x) {
      var p = paramsOf(x.h), imp = impactOf(p, sc);
      return { h: x.h, w: x.w, imp: imp, contrib: x.w * imp };
    });
    var total = parts.reduce(function (a, o) { return a + o.contrib; }, 0);
    return { total: total, parts: parts };
  }
  function portVol(r) {
    var H = r.sorted, P = H.map(function (x) { return paramsOf(x.h); }), v = 0, approx = !D.risk;
    for (var i = 0; i < H.length; i++) for (var j = 0; j < H.length; j++) {
      var rho = i === j ? 1 : pairCorr(i, j, H[i].h, H[j].h, P[i], P[j]);
      v += H[i].w * H[j].w * (P[i].vol / 100) * (P[j].vol / 100) * rho;
    }
    return { vol: Math.sqrt(Math.max(v, 0)) * 100, approx: approx };
  }
  function analyze(r) {
    if (r._px && r._pxRisk === !!D.risk) return r._px;
    var H = r.sorted, P = H.map(function (x) { return paramsOf(x.h); });
    var pv = portVol(r);
    var retS = 0, retC = 0, fxW = 0, assumedW = 0, regionEtc = 0;
    H.forEach(function (x, i) {
      if (P[i].ret1y != null) { retS += x.w * P[i].ret1y; retC += x.w; }
      fxW += x.w * (P[i].fx || 0);
      if (P[i].assumed) assumedW += x.w;
    });
    var m = (D.meta && D.meta.market) || {};
    var spK = (m.SP500 && m.USDKRW) ? ((1 + m.SP500.ret1y / 100) * (1 + m.USDKRW.ret1y / 100) - 1) * 100 : null;
    var ks = m.KOSPI ? m.KOSPI.ret1y : null;
    var bench = null, kw = r.krW, uw = r.usW;
    if (spK != null && ks != null && (kw + uw) > 0) bench = (kw * ks + uw * spK) / (kw + uw);
    var scs = scenarios().filter(function (s) { return !s.custom; }).map(function (s) {
      var st = stressOf(r, s); return { sc: s, total: st.total };
    });
    var worst = scs.reduce(function (a, o) { return (a == null || o.total < a.total) ? o : a; }, null);
    var px = {
      vol: pv.vol, volApprox: pv.approx, ret: retC > 0 ? retS / retC : null, retCov: retC, bench: bench,
      fxW: fxW, assumedW: assumedW, var1m: 1.645 * pv.vol / Math.sqrt(12), stress: scs, worst: worst,
      us20: scs.filter(function (o) { return o.sc.id === 'us20'; })[0],
      mktVol: { sp: m.SP500 && m.SP500.vol, ks: m.KOSPI && m.KOSPI.vol }
    };
    r._px = px; r._pxRisk = !!D.risk;
    return px;
  }

  /* ---------- 6축 레이더 ---------- */
  function axes(r) {
    if (!D.meta) return null;
    var px = analyze(r);
    var volScore = clamp(100 * (35 - px.vol) / (35 - 8), 0, 100);
    var etc = Math.max(0, 1 - r.krW - r.usW), mx = Math.max(r.krW, r.usW, etc);
    var regionScore = clamp(100 - (mx - 0.5) * 160, 15, 100);
    var fxScore = 100 - clamp(Math.abs(px.fxW - 0.4) / 0.6, 0, 1) * 100;
    var balScore = Math.round(0.6 * regionScore + 0.4 * fxScore);
    var growth = (px.ret != null && px.bench != null) ? Math.round(clamp(50 + (px.ret - px.bench), 0, 100)) : null;
    var mk = px.mktVol;
    return [
      { label: '분산도', score: r.scores.d, basis: '실질 ' + f1(r.effN) + '종목 · 상위 1종목 ' + f1(r.top1 * 100, 0) + '%' },
      { label: '밸류에이션', score: r.avgPrem == null ? null : r.scores.v,
        basis: r.avgPrem == null ? 'PER·PBR 데이터 없음(ETF 위주)' : '시장 대비 ' + sg(r.avgPrem * 100, 0) + ' · ' + r.valGrade.label },
      { label: '변동성 방어력', score: Math.round(volScore),
        basis: '예상 연 변동성 ' + f1(px.vol) + '%' + (mk.sp ? ' (S&P500 ' + f1(mk.sp, 0) + '% · 코스피 ' + f1(mk.ks, 0) + '%)' : '') },
      { label: '배당·현금흐름', score: r.divScore == null ? null : Math.round(r.divScore),
        basis: r.divScore == null ? '배당 데이터 없음' : '배당 ' + f1(r.divW, 2) + '% · 시장 평균 ' + f1(r.benchDiv, 2) + '%' },
      { label: '환·지역 균형', score: balScore,
        basis: '국내 ' + f1(r.krW * 100, 0) + '% · 미국 ' + f1(r.usW * 100, 0) + '% · 달러노출 ' + f1(px.fxW * 100, 0) + '%' },
      { label: '성장·성과', score: growth,
        basis: growth == null ? '1년 수익률 데이터 없음' : '최근 1년 ' + sg(px.ret, 0) + ' (시장 ' + sg(px.bench, 0) + ', 원화 기준)' }
    ];
  }

  /* ---------- 스트레스 테스트 ---------- */
  function baseAmount(r) {
    var dd = C.dividendData(r);
    return { base: dd.base, assumed: dd.assumed, dd: dd };
  }
  function riskHtml(r) {
    var px = analyze(r), b = baseAmount(r);
    var volCls = px.vol < 14 ? 'good' : px.vol < 22 ? 'mid' : px.vol < 32 ? 'warn' : 'bad';
    var scs = scenarios();
    var cards = scs.map(function (sc) {
      var st = stressOf(r, sc);
      return '<button type="button" class="pcx-scn' + (UI.scn === sc.id ? ' on' : '') + '" data-scn="' + sc.id + '" aria-pressed="' + (UI.scn === sc.id) + '">' +
        '<span class="si">' + sc.ico + '</span><b>' + sc.name + '</b>' +
        '<em class="' + (st.total < 0 ? 'neg' : 'pos') + '" data-res="' + sc.id + '">' + sg(st.total) + '</em>' +
        '<i data-amt="' + sc.id + '">' + krw(b.base * st.total / 100) + '</i></button>';
    }).join('');
    var slider = function (id, label, min, max, step, val, unit) {
      return '<label class="pcx-sl-row"><span>' + label + '</span><input class="pcx-sl" type="range" id="pcxSl-' + id + '" data-sl="' + id + '" min="' + min + '" max="' + max + '" step="' + step + '" value="' + val + '"><b id="pcxSv-' + id + '">' + (val > 0 ? '+' : '') + val + unit + '</b></label>';
    };
    return '<section class="card rep-card wide pcx-card" id="pcxRisk">' +
      '<h3><span class="h3badge">⚡</span>스트레스 테스트 · 리스크<span class="h3sub">과거 3년 시세로 계산한 추정</span></h3>' +
      '<div class="keyline ' + volCls + '"><b>예상 변동성 연 ' + f1(px.vol) + '%</b><span>1개월 95% 하락 한도 약 −' + f1(px.var1m) + '% · 달러 노출 ' + f1(px.fxW * 100, 0) + '%' +
      (px.volApprox ? ' · 상관계수 파일 로딩 전이라 근사값' : '') + '</span></div>' +
      '<div class="statgrid four">' +
      '<div><span>예상 연 변동성</span><b class="' + volCls + '">' + f1(px.vol) + '%</b></div>' +
      '<div><span>1개월 95% 하락 한도</span><b>−' + f1(px.var1m) + '%</b></div>' +
      '<div><span>최근 1년 수익률(과거)</span><b>' + (px.ret == null ? '—' : sg(px.ret)) + '</b></div>' +
      '<div><span>최악 시나리오</span><b class="bad">' + (px.worst ? sg(px.worst.total, 1) : '—') + '</b></div>' +
      '</div>' +
      '<div class="minihead">시나리오를 눌러 보세요 <span class="pcx-base">기준 투자금 ' + krwPlain(b.base) + (b.assumed ? ' 가정(금액 입력 모드에서 실제 금액 반영)' : '') + '</span></div>' +
      '<div class="pcx-scns">' + cards + '</div>' +
      '<div class="pcx-detail" id="pcxStressDetail"></div>' +
      '<details class="pcx-sliders" ' + (UI.scn === 'custom' ? 'open' : '') + '><summary>🎛️ 내 시나리오 직접 만들기</summary>' +
      slider('sp', '미국 증시(S&P500)', -40, 40, 1, UI.sp, '%') + slider('ks', '코스피', -40, 40, 1, Math.round(UI.ks), '%') +
      slider('fx', '원/달러 환율', -20, 20, 1, Math.round(UI.fx), '%') + slider('rt', '미국 10년 금리(%p)', -2, 2, 0.25, UI.rt, '%p') +
      '</details>' +
      '<p class="miniline muted pcx-note">계산 방법: 종목별 <b>충격 반응도(베타)</b>를 최근 3년 주간 수익률로 회귀해 구하고, 포트폴리오 변동 = Σ 비중 × (미국 베타×미국 충격 + 코스피 베타×코스피 충격 + 금리 민감도×금리 변화) 후 달러 자산에는 환율 변화를 곱해 더합니다. 미국·코스피가 함께 움직이는 정도(상관)는 같은 기간 통계를 씁니다. 위기 때는 상관이 더 높아지고 레버리지 상품은 비선형이라 <b>실제 낙폭은 이보다 클 수 있는 과거 데이터 기반 추정치</b>이며 예측이 아닙니다. 금리 시나리오는 주식의 금리 반응이 시기마다 달라 채권·현금성·리츠·금만 반영합니다.' +
      (px.assumedW > 0.001 ? ' 직접 입력 자산(' + f1(px.assumedW * 100, 0) + '%)은 같은 자산군 실제 종목의 중앙값을 가정했습니다.' : '') + '</p>' +
      '</section>';
  }
  function detailHtml(r) {
    var sc = scenarios().filter(function (s) { return s.id === UI.scn; })[0] || scenarios()[0];
    var st = stressOf(r, sc), b = baseAmount(r);
    var parts = st.parts.slice().sort(function (a, c) { return Math.abs(c.contrib) - Math.abs(a.contrib); }).slice(0, 7);
    var mx = Math.max.apply(null, parts.map(function (p) { return Math.abs(p.contrib); }).concat([0.01]));
    var rows = parts.map(function (p) {
      return '<li><span class="nm">' + esc(p.h.name) + '<em>' + f1(p.w * 100, 0) + '%</em></span>' +
        '<span class="bar"><i class="' + (p.contrib < 0 ? 'neg' : 'pos') + '" style="width:' + clamp(Math.abs(p.contrib) / mx * 100, 2, 100).toFixed(1) + '%"></i></span>' +
        '<span class="v ' + (p.contrib < 0 ? 'neg' : 'pos') + '">' + sg(p.contrib, 2) + 'p</span></li>';
    }).join('');
    var shock = [];
    if (sc.sp) shock.push('미국 ' + sg(sc.sp, 1)); if (sc.ks) shock.push('코스피 ' + sg(sc.ks, 1));
    if (sc.fx) shock.push('원/달러 ' + sg(sc.fx, 1)); if (sc.rt) shock.push('금리 ' + (sc.rt > 0 ? '+' : '−') + Math.abs(sc.rt) + '%p');
    return '<div class="pcx-dhead"><div><span>' + sc.ico + ' ' + esc(sc.name) + '</span><small>' + esc(sc.desc) + (shock.length ? ' · 적용 충격: ' + shock.join(' / ') : '') + '</small></div>' +
      '<div class="pcx-dbig ' + (st.total < 0 ? 'neg' : 'pos') + '"><b>' + sg(st.total, 1) + '</b><span>' + krw(b.base * st.total / 100) + '</span></div></div>' +
      '<div class="minihead">종목별 기여도(%p, 상위 7)</div><ul class="pcx-contrib">' + rows + '</ul>';
  }
  function refreshStress(r) {
    var scs = scenarios(), b = baseAmount(r);
    scs.forEach(function (sc) {
      var st = stressOf(r, sc);
      var e = document.querySelector('[data-res="' + sc.id + '"]'), a = document.querySelector('[data-amt="' + sc.id + '"]');
      if (e) { e.textContent = sg(st.total); e.className = st.total < 0 ? 'neg' : 'pos'; }
      if (a) a.textContent = krw(b.base * st.total / 100);
    });
    Array.prototype.forEach.call(document.querySelectorAll('.pcx-scn'), function (x) {
      var on = x.getAttribute('data-scn') === UI.scn; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on);
    });
    var d = el('pcxStressDetail'); if (d) d.innerHTML = detailHtml(r);
    ['sp', 'ks', 'fx', 'rt'].forEach(function (k) {
      var sl = el('pcxSl-' + k), lab = el('pcxSv-' + k), v = UI[k];
      if (sl && document.activeElement !== sl) sl.value = v;
      if (lab) lab.textContent = (v > 0 ? '+' : '') + (k === 'rt' ? v : Math.round(v)) + (k === 'rt' ? '%p' : '%');
    });
  }

  /* ---------- 월 현금흐름 ---------- */
  function cashflow(r) {
    var dd = C.dividendData(r), scale = r.divC > 0 ? 1 / r.divC : 0, mon = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], even = 0, tot = 0;
    r.sorted.forEach(function (x) {
      var d = x.h.div; if (d == null || !isFinite(d) || d <= 0) return;
      var amt = dd.base * x.w * d * scale / 100; tot += amt;
      var m = x.h.divM;
      if (!m) { even += x.w; for (var k = 0; k < 12; k++) mon[k] += amt / 12; }
      else for (var q = 0; q < 12; q++) mon[q] += amt * m[q] / 100;
    });
    return { dd: dd, mon: mon, tot: tot, even: even };
  }
  function cashHtml(r) {
    var cf = cashflow(r), mx = Math.max.apply(null, cf.mon.concat([1])), net = 1 - cf.dd.effRate;
    var W = 600, Hh = 190, bw = 34, gap = (W - 12 * bw) / 13, bars = '', labs = '';
    cf.mon.forEach(function (v, i) {
      var x = gap + i * (bw + gap), h = v > 0 ? Math.max(3, v / mx * 120) : 0, y = 150 - h;
      bars += '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + bw + '" height="' + h.toFixed(1) + '" rx="6" class="' + (v > 0 ? 'pcx-b' : 'pcx-b0') + '"/>';
      if (v > 0) labs += '<text x="' + (x + bw / 2).toFixed(1) + '" y="' + (y - 6).toFixed(1) + '" text-anchor="middle" class="pcx-bv">' + (v >= 1e4 ? Math.round(v * net / 1e4) + '만' : Math.round(v * net / 1000) / 10 + '만') + '</text>';
      labs += '<text x="' + (x + bw / 2).toFixed(1) + '" y="172" text-anchor="middle" class="pcx-bl">' + (i + 1) + '월</text>';
    });
    var zero = cf.mon.filter(function (v) { return v <= 0; }).length;
    var topM = cf.mon.indexOf(mx) + 1;
    return '<section class="card rep-card wide pcx-card" id="pcxCash">' +
      '<h3><span class="h3badge">💰</span>월 현금흐름 시뮬레이션<span class="h3sub">세후 · 배당락일 기준</span></h3>' +
      (cf.tot > 0
        ? '<div class="statgrid four"><div><span>연 예상 배당(세전)</span><b>' + krwPlain(cf.tot) + '</b></div><div><span>세후 월 평균</span><b>' + krwPlain(cf.tot * net / 12) + '</b></div>' +
          '<div><span>가장 많이 받는 달</span><b>' + topM + '월</b></div><div><span>배당 없는 달</span><b class="' + (zero >= 6 ? 'mid' : 'good') + '">' + zero + '개월</b></div></div>' +
          '<svg class="pcx-chart" viewBox="0 0 ' + W + ' ' + Hh + '" role="img" aria-label="월별 세후 예상 배당금 막대 차트">' +
          '<line x1="0" y1="150" x2="' + W + '" y2="150" stroke="var(--line)"/>' + bars + labs + '</svg>'
        : '<p class="miniline muted">배당수익률 데이터가 있는 종목이 없어 현금흐름을 그리지 못했습니다.</p>') +
      '<p class="miniline muted">각 종목이 <b>최근 1년 동안 실제로 배당락(분배)된 달</b>의 비율로 연 배당금을 나눴습니다(막대 숫자=세후 만원, 국내 15.4%·미국 15% 적용). 기준 투자금은 ' + krwPlain(cf.dd.base) + (cf.dd.assumed ? '(가정)' : '') +
      '이고, 실제 입금은 보통 배당락 뒤 몇 주~수개월 늦습니다. 국내 결산배당은 특정 달에 몰리고, 미국 월배당·커버드콜 ETF는 매달 고르게 나옵니다.' +
      (cf.even > 0 ? ' 직접 입력 종목(' + f1(cf.even * 100, 0) + '%)은 월별 이력이 없어 12개월 균등으로 가정했습니다.' : '') + '</p>' +
      (!cf.dd.assumed && cf.tot >= 15000000 ? '<p class="pcx-warnline">연 배당(세전) ' + krwPlain(cf.tot) + ' — 금융소득이 연 2,000만 원을 넘으면 금융소득종합과세 대상이 될 수 있습니다. ISA·연금계좌 활용을 점검해 보세요.</p>' : '') +
      '</section>';
  }

  /* ---------- 인사이트 ---------- */
  function insights(r) {
    var px = analyze(r), out = [], H = r.sorted, b = baseAmount(r);
    function add(lv, t, d) { out.push({ lv: lv, t: t, d: d }); }
    var top = H.filter(function (x) { return C.lookK(x.h) === 1; })[0];
    if (top && top.w >= 0.3) add('warn', '한 종목 집중', top.h.name + ' 비중 ' + f1(top.w * 100, 0) + '%. 이 종목이 하루에 10% 빠지면 포트폴리오가 ' + f1(top.w * 10) + '% 흔들립니다. 20~25% 이내로 줄이는 것이 일반적인 기준입니다.');
    var sec = r.secList.filter(function (s) { return !{ ETF: 1, BOND: 1, CASH: 1, GOLD: 1 }[s.key]; })[0];
    if (sec && sec.w >= 0.5) add('warn', sec.label + ' 섹터 과다', sec.label + ' 비중이 ' + f1(sec.w * 100, 0) + '%입니다. 같은 업황 변수에 함께 흔들려 종목 수가 많아도 분산 효과가 작습니다.');
    if (r.krW >= 0.85 || r.usW >= 0.85) {
      var side = r.krW >= 0.85 ? '국내' : '미국', codeAdd = r.krW >= 0.85 ? 'VOO' : '069500';
      var ev = blendEval(r, [[codeAdd, 100]], 0.2);
      add('info', side + ' 단일 시장 ' + f1((r.krW >= 0.85 ? r.krW : r.usW) * 100, 0) + '%', (ev ? (r.krW >= 0.85 ? 'S&P500(VOO)' : '코스피200') + ' 20%를 섞으면 예상 변동성이 ' + f1(px.vol) + '% → ' + f1(ev.px.vol) + '%로 달라집니다(과거 3년 상관 기준). ' : '') + '투자 지역이 하나면 그 시장의 정책·환율 리스크를 분산할 수 없습니다.');
    }
    if (px.fxW >= 0.7) {
      var dn = stressOf(r, { sp: 0, ks: 0, fx: -10, rt: 0 }).total, up = stressOf(r, { sp: 0, ks: 0, fx: 10, rt: 0 }).total;
      add('info', '달러 자산 ' + f1(px.fxW * 100, 0) + '% — 환율이 곧 수익률', '원/달러가 10% 내리면 ' + sg(dn, 1) + ', 10% 오르면 ' + sg(up, 1) + '. 최근 1년 원/달러는 ' + sg(D.meta.market.USDKRW.ret1y, 1) + ' 움직였습니다. 환헤지(H) 상품이나 원화 자산 일부로 노출을 조절할 수 있습니다.');
    } else if (px.fxW <= 0.02 && r.krW >= 0.9) {
      add('info', '원화 자산 100% 구성', '달러 자산이 없어 환율 변동에서는 자유롭지만, 원화 약세 국면에서는 구매력 방어 수단이 없습니다.');
    }
    var cc = H.filter(function (x) { return x.h.theme === '커버드콜ETF'; }).reduce(function (a, x) { return a + x.w; }, 0);
    if (cc >= 0.1) add('info', '커버드콜 ETF ' + f1(cc * 100, 0) + '% — 높은 분배율의 이면', '분배율이 높게 보여도 옵션 프리미엄·원금 환급 성격이 섞여 있고, 주가 급등 구간 수익은 제한됩니다. 분배율이 아니라 총수익률(1년 수익률)로 함께 비교하세요.');
    var lev = H.filter(function (x) { return x.h.theme === '레버리지ETF' || x.h.theme === '인버스ETF'; });
    var levW = lev.reduce(function (a, x) { return a + x.w; }, 0);
    if (levW >= 0.05) add('warn', '레버리지·인버스 ETF ' + f1(levW * 100, 0) + '%', lev.map(function (x) { return x.h.name; }).join('·') + ' — 일일 수익률의 배수를 추종해 장기 보유 시 기초지수와 괴리가 생기고(변동성 끌림), 급락 시 낙폭이 비선형으로 커집니다.');
    // 중복 노출 (상관 0.95 이상)
    var dup = [];
    for (var i = 0; i < H.length; i++) for (var j = i + 1; j < H.length; j++) {
      if (H[i].w < 0.05 || H[j].w < 0.05) continue;
      var pa = paramsOf(H[i].h), pb = paramsOf(H[j].h);
      if (H[i].h.custom || H[j].h.custom || !D.risk) continue;
      var cr = pairCorr(i, j, H[i].h, H[j].h, pa, pb);
      if (cr >= 0.95) dup.push({ a: H[i], b: H[j], c: cr });
    }
    dup.sort(function (x, y) { return (y.a.w + y.b.w) - (x.a.w + x.b.w); });
    if (dup.length) add('warn', '사실상 같은 자산 중복', dup.slice(0, 2).map(function (d) { return d.a.h.name + ' · ' + d.b.h.name + '(상관 ' + f1(d.c, 2) + ', 합산 ' + f1((d.a.w + d.b.w) * 100, 0) + '%)'; }).join(' / ') + ' — 최근 3년 주간 수익률이 거의 같이 움직였습니다. 종목 수만 늘었지 분산은 되지 않았을 수 있습니다.');
    var defW = H.reduce(function (a, x) { var p = paramsOf(x.h); return a + ((p.ac === 'bond' || p.ac === 'cash' || p.ac === 'gold') ? x.w : 0); }, 0);
    if (defW < 0.05 && px.vol >= 22) add('warn', '방어 자산 거의 없음', '채권·현금성·금 비중이 ' + f1(defW * 100, 0) + '%이고 예상 변동성이 연 ' + f1(px.vol) + '%입니다. 최악 시나리오(' + (px.worst ? px.worst.sc.name : '—') + ')에서 ' + (px.worst ? sg(px.worst.total, 1) : '—') + '. 단기채·CD금리·금 ETF를 5~15% 두면 낙폭이 줄어드는 경향이 있습니다.');
    var bondW = H.reduce(function (a, x) { var p = paramsOf(x.h); return a + (p.ac === 'bond' ? x.w : 0); }, 0);
    if (bondW >= 0.15) {
      var rr = stressOf(r, { sp: 0, ks: 0, fx: 0, rt: 1 }).total;
      add('info', '채권 ' + f1(bondW * 100, 0) + '% — 금리 민감', '미국 금리가 1%p 오르면 포트폴리오가 약 ' + sg(rr, 1) + '(채권·리츠·금 반영). 장기채 ETF일수록 민감합니다.');
    }
    if (r.divW >= 3.5) add('info', '배당률 ' + f1(r.divW, 2) + '%', '배당이 높을수록 배당락만큼 주가가 내려가므로 총수익(주가+배당)으로 판단해야 합니다. 세금은 배당소득세 15.4%(국내)·15%(미국)가 먼저 떼입니다.');
    if (!b.assumed && b.dd.annual >= 15000000) add('warn', '금융소득종합과세 구간 접근', '연 예상 배당 ' + krwPlain(b.dd.annual) + ' — 이자·배당이 연 2,000만 원을 넘으면 다른 소득과 합산 과세됩니다.');
    if (px.worst && px.worst.total <= -30) add('warn', '최악 시나리오 ' + sg(px.worst.total, 1), px.worst.sc.name + ' 상황에서 통계상 이 정도 평가손실이 날 수 있습니다. 감내 가능한 손실 한도와 비교해 보세요.');
    if (px.vol < 12 && out.length < 3) add('good', '변동성이 낮은 구성', '예상 변동성 연 ' + f1(px.vol) + '%로 시장보다 훨씬 잔잔한 구성입니다. 대신 상승장에서 수익이 덜 따라올 수 있습니다.');
    if (!out.length) add('good', '눈에 띄는 약점 없음', '집중·환노출·중복·방어자산 등 주요 점검 항목에서 특별한 경고가 없습니다. 비중이 틀어지면 1년에 1~2번 리밸런싱하세요.');
    var rank = { warn: 0, info: 1, good: 2 };
    out.sort(function (a, c) { return rank[a.lv] - rank[c.lv]; });
    return out.slice(0, 7);
  }
  function insightHtml(r) {
    var list = insights(r);
    return '<section class="card rep-card wide pcx-card" id="pcxInsight">' +
      '<h3><span class="h3badge">🔎</span>내 구성에 맞춘 진단 인사이트<span class="h3sub">입력한 종목에 반응합니다</span></h3>' +
      '<ul class="pcx-ins">' + list.map(function (x) {
        return '<li class="' + x.lv + '"><span class="tag">' + ({ warn: '주의', info: '참고', good: '양호' }[x.lv]) + '</span><div><b>' + esc(x.t) + '</b><p>' + esc(x.d) + '</p></div></li>';
      }).join('') + '</ul></section>';
  }

  /* ---------- 프리셋 비교 · 리밸런싱 ---------- */
  function mkList(items, frac) {
    var out = [];
    items.forEach(function (it) {
      var h = C.makeHolding(it[0], it[1]);
      if (h) { h.raw = Math.round(it[1] * frac * 100) / 100; h.unit = 'pct'; out.push(h); }
    });
    return out;
  }
  function mineList(frac) {
    var w = C.weightsOf(C.state.holdings);
    return C.state.holdings.map(function (h, i) {
      var c = {}; for (var k in h) if (Object.prototype.hasOwnProperty.call(h, k)) c[k] = h[k];
      c.raw = Math.round(w[i] * 10000 * frac) / 100; c.unit = 'pct'; return c;
    }).filter(function (h) { return h.raw > 0; });
  }
  function blendList(items, mix) {
    var list = mineList(1 - mix), add = mkList(items, mix);
    add.forEach(function (a) {
      var hit = null;
      list.forEach(function (x) { if (x.code === a.code) hit = x; });
      if (hit) hit.raw = Math.round((hit.raw + a.raw) * 100) / 100; else list.push(a);
    });
    return list;
  }
  function evalList(list) {
    var rr = C.diagnose(list); if (!rr) return null;
    var px = analyze(rr);
    return { r: rr, px: px, score: rr.scores.total, vol: px.vol, ret: px.ret, div: rr.divW, us20: px.us20 ? px.us20.total : null, worst: px.worst ? px.worst.total : null, fx: px.fxW };
  }
  function blendEval(r, items, mix) { var rr = evalList(blendList(items, mix)); return rr; }
  function cmpHtml(r) {
    var mine = evalList(mineList(1)); if (!mine) return '';
    var rows = [{ id: 'mine', name: '내 포트폴리오', sub: C.state.holdings.length + '종목', ev: mine }];
    CMP.forEach(function (p) {
      var list = mkList(p.items, 1);
      if (list.length !== p.items.length) return;
      rows.push({ id: p.id, name: p.name, sub: p.sub, ev: evalList(list) });
    });
    var cols = [
      { k: 'score', label: '종합 점수', fmt: function (v) { return v + '점'; }, best: 'max' },
      { k: 'vol', label: '예상 변동성', fmt: function (v) { return f1(v) + '%'; }, best: 'min' },
      { k: 'ret', label: '1년 수익(과거)', fmt: function (v) { return sg(v, 1); }, best: 'max' },
      { k: 'div', label: '배당률', fmt: function (v) { return f1(v, 2) + '%'; }, best: 'max' },
      { k: 'us20', label: '미국 −20% 시', fmt: function (v) { return sg(v, 1); }, best: 'max' },
      { k: 'fx', label: '달러 노출', fmt: function (v) { return f1(v * 100, 0) + '%'; }, best: null }
    ];
    var ext = {};
    cols.forEach(function (c) {
      var vals = rows.map(function (x) { return x.ev[c.k]; }).filter(function (v) { return v != null && isFinite(v); });
      ext[c.k] = { mx: Math.max.apply(null, vals), mn: Math.min.apply(null, vals) };
    });
    var thead = '<tr><th>구성</th>' + cols.map(function (c) { return '<th>' + c.label + '</th>'; }).join('') + '</tr>';
    var tbody = rows.map(function (x) {
      return '<tr class="' + (x.id === 'mine' ? 'me' : '') + (UI.cmp === x.id ? ' sel' : '') + '"><td class="nm">' + (x.id === 'mine' ? '<b>' + x.name + '</b>' : '<button type="button" class="pcx-pick" data-cmp="' + x.id + '">' + esc(x.name) + '</button>') + '<small>' + esc(x.sub) + '</small></td>' +
        cols.map(function (c) {
          var v = x.ev[c.k], cls = '';
          if (v != null && c.best && rows.length > 2) { if ((c.best === 'max' && v === ext[c.k].mx) || (c.best === 'min' && v === ext[c.k].mn)) cls = 'best'; else if ((c.best === 'max' && v === ext[c.k].mn) || (c.best === 'min' && v === ext[c.k].mx)) cls = 'worst'; }
          return '<td class="' + cls + '">' + (v == null ? '—' : c.fmt(v)) + '</td>';
        }).join('') + '</tr>';
    }).join('');
    return '<section class="card rep-card wide pcx-card" id="pcxCmp">' +
      '<h3><span class="h3badge">⚖️</span>인기 구성과 비교 · 리밸런싱 시뮬레이터<span class="h3sub">같은 기준으로 계산</span></h3>' +
      '<div class="pcx-tblwrap"><table class="pcx-tbl"><thead>' + thead + '</thead><tbody>' + tbody + '</tbody></table></div>' +
      '<p class="pcx-hint">← 좌우로 밀어서 모든 항목을 볼 수 있어요</p>' +
      '<p class="miniline muted">초록=이 항목에서 가장 좋은 구성, 빨강=가장 나쁜 구성. 변동성은 낮을수록, 나머지는 높을수록 유리하게 표시했습니다. 1년 수익은 과거 원화 기준이며 미래를 보장하지 않습니다. 비교 구성은 교육용 예시입니다.</p>' +
      '<div class="pcx-rebal" id="pcxRebal">' + rebalHtml(r) + '</div></section>';
  }
  function rebalHtml(r) {
    var p = CMP.filter(function (x) { return x.id === UI.cmp; })[0] || CMP[2];
    var mix = UI.mix / 100, ev0 = evalList(mineList(1)), list = blendList(p.items, mix), ev1 = evalList(list);
    if (!ev0 || !ev1) return '';
    function dl(a, b, unit, goodUp, d) {
      if (a == null || b == null) return '';
      var diff = b - a, good = goodUp ? diff > 0 : diff < 0;
      if (Math.abs(diff) < 0.05 && (d == null)) return '<em class="flat">±0</em>';
      return '<em class="' + (Math.abs(diff) < 0.05 ? 'flat' : good ? 'up' : 'down') + '">' + (diff > 0 ? '+' : '−') + f1(Math.abs(diff), d == null ? 1 : d) + unit + '</em>';
    }
    var cells = [
      ['종합 점수', ev0.score + '점', ev1.score + '점', dl(ev0.score, ev1.score, '점', true, 0)],
      ['예상 변동성', f1(ev0.vol) + '%', f1(ev1.vol) + '%', dl(ev0.vol, ev1.vol, '%p', false)],
      ['미국 −20% 시', sg(ev0.us20, 1), sg(ev1.us20, 1), dl(ev0.us20, ev1.us20, '%p', true)],
      ['배당률', f1(ev0.div, 2) + '%', f1(ev1.div, 2) + '%', dl(ev0.div, ev1.div, '%p', true, 2)],
      ['달러 노출', f1(ev0.fx * 100, 0) + '%', f1(ev1.fx * 100, 0) + '%', dl(ev0.fx * 100, ev1.fx * 100, '%p', false, 0)]
    ].map(function (c) { return '<div><span>' + c[0] + '</span><b>' + c[1] + ' → ' + c[2] + '</b>' + c[3] + '</div>'; }).join('');
    var wNow = {}, wNew = {}, names = {}, w0 = C.weightsOf(C.state.holdings);
    C.state.holdings.forEach(function (h, i) { wNow[h.code] = (wNow[h.code] || 0) + w0[i]; names[h.code] = h.name; });
    var w1 = C.weightsOf(list);
    list.forEach(function (h, i) { wNew[h.code] = (wNew[h.code] || 0) + w1[i]; names[h.code] = h.name; });
    var codes = Object.keys(names).map(function (c) { return { c: c, a: wNow[c] || 0, b: wNew[c] || 0 }; })
      .sort(function (x, y) { return Math.abs(y.b - y.a) - Math.abs(x.b - x.a); }).slice(0, 8);
    var rowsHtml = codes.map(function (o) {
      var d = (o.b - o.a) * 100;
      return '<li><span class="nm">' + esc(names[o.c]) + '</span><span class="ab">' + f1(o.a * 100, 1) + '% → <b>' + f1(o.b * 100, 1) + '%</b></span><span class="d ' + (d > 0.05 ? 'up' : d < -0.05 ? 'down' : '') + '">' + (d > 0 ? '+' : d < 0 ? '−' : '') + f1(Math.abs(d), 1) + '%p</span></li>';
    }).join('');
    return '<div class="pcx-rhead"><b>🔁 리밸런싱 시뮬레이터</b><span>“' + esc(p.name) + '” 구성을 내 포트폴리오에 섞어 보면?</span></div>' +
      '<div class="pcx-chips">' + CMP.map(function (x) { return '<button type="button" class="pcx-chip' + (x.id === p.id ? ' on' : '') + '" data-cmp="' + x.id + '">' + esc(x.name) + '</button>'; }).join('') + '</div>' +
      '<label class="pcx-mix"><span>섞는 비율</span><input type="range" id="pcxMix" min="0" max="100" step="5" value="' + UI.mix + '"><b id="pcxMixV">' + UI.mix + '%</b></label>' +
      '<div class="pcx-after">' + cells + '</div>' +
      '<div class="minihead">비중 변화(변화 큰 순 8)</div><ul class="pcx-wchg">' + rowsHtml + '</ul>' +
      '<div class="sharebtns"><button type="button" class="btn primary" id="pcxApply">이 구성으로 적용해 보기</button>' +
      (UI.undo ? '<button type="button" class="btn" id="pcxUndo">↺ 적용 전으로 되돌리기</button>' : '') + '</div>' +
      '<p class="miniline muted">“적용”하면 위 입력창의 종목·비중이 바뀌고(비중 % 모드) 진단이 다시 계산됩니다. 언제든 되돌릴 수 있고, 매수·매도 권유가 아닌 구조 비교용 시뮬레이션입니다. 실제 거래에는 세금·거래비용이 듭니다.</p>';
  }
  function refreshRebal(r) { var b = el('pcxRebal'); if (b) b.innerHTML = rebalHtml(r); }

  /* ---------- 공유 카드(Canvas) ---------- */
  var frog = null;
  function loadFrog(cb) {
    if (frog) return cb(frog.complete && frog.naturalWidth ? frog : null);
    frog = new Image(); frog.onload = function () { cb(frog); }; frog.onerror = function () { cb(null); }; frog.src = 'assets/frog-mascot.png';
  }
  var FONT = '"Pretendard","Apple SD Gothic Neo","Noto Sans KR","Noto Sans CJK KR","Malgun Gothic",system-ui,sans-serif';
  function rr(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
  function wrap(ctx, text, x, y, maxW, lh, maxLines) {
    var line = '', n = 0;
    for (var i = 0; i < text.length; i++) {
      var t = line + text[i];
      if (ctx.measureText(t).width > maxW && line) {
        n++; if (n >= maxLines) { ctx.fillText(line.replace(/\s+$/, '').slice(0, -1) + '…', x, y); return y + lh; }
        ctx.fillText(line, x, y); y += lh; line = text[i] === ' ' ? '' : text[i];
      } else line = t;
    }
    if (line) { ctx.fillText(line, x, y); y += lh; }
    return y;
  }
  function drawCard(r, canvas, frogImg) {
    var W = 1080, H = 1350, ctx = canvas.getContext('2d'), px = analyze(r), ax = axes(r) || [];
    canvas.width = W; canvas.height = H;
    var g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#e8f0ff'); g.addColorStop(1, '#f7fbff');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#ffffff'; rr(ctx, 36, 36, W - 72, H - 72, 44); ctx.fill();
    ctx.strokeStyle = '#dbe6f8'; ctx.lineWidth = 2; ctx.stroke();
    var band = r.scores.total >= 70 ? ['양호', '#059669'] : r.scores.total >= 55 ? ['보통', '#2563eb'] : r.scores.total >= 40 ? ['주의', '#d97706'] : ['취약', '#e11d48'];
    // header
    if (frogImg) ctx.drawImage(frogImg, 84, 72, 92, 92);
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    ctx.fillStyle = '#0f172a'; ctx.font = '800 38px ' + FONT; ctx.fillText('주식하는 개구리', 194, 112);
    ctx.fillStyle = '#5b6b85'; ctx.font = '600 26px ' + FONT; ctx.fillText('AI 포트폴리오 진단', 194, 152);
    ctx.textAlign = 'right'; ctx.font = '600 22px ' + FONT; ctx.fillText('시세 기준일 ' + (D.meta ? D.meta.asOf : ''), W - 84, 112);
    ctx.fillText('원화 기준 · 과거 데이터 추정', W - 84, 148);
    // gauge
    var cx = 290, cy = 400, R = 140;
    ctx.lineWidth = 30; ctx.lineCap = 'round';
    ctx.strokeStyle = '#e8eef9'; ctx.beginPath(); ctx.arc(cx, cy, R, Math.PI * 0.75, Math.PI * 2.25); ctx.stroke();
    ctx.strokeStyle = band[1]; ctx.beginPath(); ctx.arc(cx, cy, R, Math.PI * 0.75, Math.PI * (0.75 + 1.5 * clamp(r.scores.total, 0, 100) / 100)); ctx.stroke();
    ctx.textAlign = 'center'; ctx.fillStyle = '#0f172a'; ctx.font = '900 104px ' + FONT; ctx.fillText(String(r.scores.total), cx, cy + 28);
    ctx.fillStyle = '#5b6b85'; ctx.font = '700 26px ' + FONT; ctx.fillText('/ 100', cx, cy + 66);
    ctx.fillStyle = band[1]; rr(ctx, cx - 62, cy + 112, 124, 46, 23); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = '800 26px ' + FONT; ctx.fillText('종합 ' + band[0], cx, cy + 145);
    // personality
    ctx.textAlign = 'left'; ctx.fillStyle = '#2563eb'; ctx.font = '800 24px ' + FONT; ctx.fillText('내 포트폴리오 성격', 520, 290);
    ctx.fillStyle = '#0f172a'; ctx.font = '900 52px ' + FONT;
    var y = wrap(ctx, r.personality.name, 520, 352, 470, 62, 2);
    ctx.fillStyle = '#475569'; ctx.font = '500 25px ' + FONT;
    wrap(ctx, r.personality.desc, 520, y + 8, 470, 38, 4);
    // radar
    var rx = 290, ry = 775, RR = 118, n = ax.length || 6;
    function pt(i, f) { var a = -Math.PI / 2 + i * 2 * Math.PI / n; return [rx + Math.cos(a) * RR * f, ry + Math.sin(a) * RR * f]; }
    ctx.lineWidth = 2; ctx.lineCap = 'butt'; ctx.strokeStyle = '#dbe6f8';
    [0.33, 0.66, 1].forEach(function (f) { ctx.beginPath(); for (var i = 0; i < n; i++) { var p = pt(i, f); if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); } ctx.closePath(); ctx.stroke(); });
    for (var i = 0; i < n; i++) { var p0 = pt(i, 1); ctx.beginPath(); ctx.moveTo(rx, ry); ctx.lineTo(p0[0], p0[1]); ctx.stroke(); }
    ctx.beginPath(); var first = true;
    ax.forEach(function (a, i) { var p = pt(i, clamp(a.score == null ? 0 : a.score, 0, 100) / 100); if (first) { ctx.moveTo(p[0], p[1]); first = false; } else ctx.lineTo(p[0], p[1]); });
    ctx.closePath(); ctx.fillStyle = 'rgba(37,99,235,.18)'; ctx.fill(); ctx.strokeStyle = '#2563eb'; ctx.lineWidth = 4; ctx.stroke();
    ctx.textAlign = 'center';
    ax.forEach(function (a, i) {
      var p = pt(i, 1.36);
      ctx.fillStyle = '#0f172a'; ctx.font = '700 23px ' + FONT; ctx.fillText(a.label, p[0], p[1] - 2);
      ctx.fillStyle = '#2563eb'; ctx.font = '800 23px ' + FONT; ctx.fillText(a.score == null ? '—' : a.score + '점', p[0], p[1] + 26);
    });
    // metric boxes
    var mets = [
      ['예상 연 변동성', f1(px.vol) + '%', '#0f172a'],
      ['최근 1년 수익(과거)', px.ret == null ? '—' : sg(px.ret, 1), px.ret != null && px.ret < 0 ? '#e11d48' : '#059669'],
      ['배당수익률', f1(r.divW, 2) + '%', '#0f172a'],
      ['미국 −20% 시', px.us20 ? sg(px.us20.total, 1) : '—', '#e11d48']
    ];
    mets.forEach(function (m, i) {
      var bx = 560 + (i % 2) * 238, by = 620 + Math.floor(i / 2) * 150;
      ctx.fillStyle = '#f4f7fc'; rr(ctx, bx, by, 222, 130, 22); ctx.fill();
      ctx.textAlign = 'left'; ctx.fillStyle = '#5b6b85'; ctx.font = '600 22px ' + FONT; ctx.fillText(m[0], bx + 20, by + 42);
      ctx.fillStyle = m[2]; ctx.font = '900 44px ' + FONT; ctx.fillText(m[1], bx + 20, by + 98);
    });
    // holdings
    ctx.textAlign = 'left'; ctx.fillStyle = '#0f172a'; ctx.font = '800 28px ' + FONT; ctx.fillText('상위 보유 비중', 84, 1010);
    var top5 = r.sorted.slice(0, 5), mxw = Math.max(top5[0] ? top5[0].w : 0.01, 0.01);
    top5.forEach(function (x, i) {
      var yy = 1056 + i * 46, nm = UI.hideNames ? '종목 ' + (i + 1) + ' · ' + ((C.SECTOR[x.h.sector] || {}).label || '기타') : x.h.name;
      ctx.fillStyle = '#334155'; ctx.font = '600 24px ' + FONT; ctx.textAlign = 'left';
      var t = nm; while (ctx.measureText(t).width > 300 && t.length > 2) t = t.slice(0, -1); if (t !== nm) t += '…';
      ctx.fillText(t, 84, yy);
      ctx.fillStyle = '#e8eef9'; rr(ctx, 410, yy - 22, 480, 24, 12); ctx.fill();
      ctx.fillStyle = '#2563eb'; rr(ctx, 410, yy - 22, Math.max(24, 480 * x.w / mxw), 24, 12); ctx.fill();
      ctx.fillStyle = '#0f172a'; ctx.font = '800 24px ' + FONT; ctx.textAlign = 'right'; ctx.fillText(f1(x.w * 100, 1) + '%', 996, yy);
    });
    // footer
    ctx.textAlign = 'left'; ctx.fillStyle = '#2563eb'; ctx.font = '800 26px ' + FONT; ctx.fillText('ant-econ.github.io/portfolio-check.html', 84, 1296);
    ctx.fillStyle = '#7b8aa5'; ctx.font = '500 20px ' + FONT;
    ctx.fillText('교육용 참고 자료이며 투자 권유가 아닙니다 · 과거 데이터 기반 추정, 미래 수익을 보장하지 않습니다', 84, 1326);
  }
  function renderCard(r) {
    var wrapEl = el('pcCardWrap'); if (!wrapEl) return;
    wrapEl.innerHTML = '<canvas id="pcCardCanvas" class="pcx-canvas" aria-label="포트폴리오 진단 공유 카드"></canvas>' +
      '<label class="pcx-hide"><input type="checkbox" id="pcxHideNames"' + (UI.hideNames ? ' checked' : '') + '> 카드에 종목명 숨기기(비중·섹터만 표시)</label>';
    loadFrog(function (img) { var c = el('pcCardCanvas'); if (c) drawCard(r, c, img); });
  }
  function cardBlob(cb) {
    var c = el('pcCardCanvas'); if (!c) return cb(null);
    if (c.toBlob) c.toBlob(cb, 'image/png'); else cb(null);
  }
  function savePng() {
    cardBlob(function (b) {
      if (!b) { C.toast('이미지를 만들지 못했습니다. 브라우저를 업데이트해 주세요.'); return; }
      var a = document.createElement('a'), u = URL.createObjectURL(b), d = new Date();
      a.href = u; a.download = 'portfolio-diagnosis-' + d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0') + '.png';
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(u); }, 3000);
      C.toast('결과 카드 이미지를 저장했습니다');
    });
  }
  function shareNative(r) {
    var url = location.origin + location.pathname + '?p=' + C.encodeState();
    var text = '[주식하는 개구리] AI 포트폴리오 진단 ' + r.scores.total + '점 · ' + r.personality.name;
    cardBlob(function (b) {
      try {
        var file = b ? new File([b], 'portfolio-diagnosis.png', { type: 'image/png' }) : null;
        if (navigator.canShare && file && navigator.canShare({ files: [file] })) {
          navigator.share({ files: [file], title: '내 포트폴리오 AI 진단', text: text + '\n' + url }).catch(function () {});
          return;
        }
        if (navigator.share) { navigator.share({ title: '내 포트폴리오 AI 진단', text: text, url: url }).catch(function () {}); return; }
      } catch (e) {}
      C.copy(text + '\n' + url, '공유 문구와 링크를 복사했습니다 — X·카카오톡에 붙여넣으세요');
    });
  }
  function textLines(r) {
    if (!D.meta) return [];
    var px = analyze(r), L = [];
    L.push('· 리스크: 예상 변동성 연 ' + f1(px.vol) + '% · 1개월 95% 하락 한도 −' + f1(px.var1m) + '%' + (px.ret != null ? ' · 최근 1년 ' + sg(px.ret, 1) : ''));
    if (px.us20) L.push('· 스트레스: 미국 −20% 시 ' + sg(px.us20.total, 1) + (px.worst ? ' / 최악 시나리오(' + px.worst.sc.name + ') ' + sg(px.worst.total, 1) : ''));
    L.push('· 과거 데이터 기반 추정 · 투자 권유 아님 (시세 기준일 ' + D.meta.asOf + ')');
    return L;
  }

  /* ---------- 렌더 훅 & 이벤트 ---------- */
  function afterReport(r, box) {
    if (!D.meta) return;
    var grid = box.querySelector('.rep-grid');
    if (grid) {
      var old = el('pcPro'); if (old) old.remove();
      var wrapEl = document.createElement('div'); wrapEl.id = 'pcPro';
      wrapEl.innerHTML = riskHtml(r) + insightHtml(r) + cashHtml(r) + cmpHtml(r);
      grid.parentNode.insertBefore(wrapEl, grid);
      refreshStress(r);
    }
    renderCard(r);
    if (!UI.bound) { UI.bound = true; bind(box); }
  }
  function bind(box) {
    function cur() { return C.diagnose(); }
    box.addEventListener('click', function (e) {
      var t = e.target; if (!t.closest) return;
      var s = t.closest('[data-scn]');
      if (s) {
        var id = s.getAttribute('data-scn'); UI.scn = id;
        var sc = scenarios().filter(function (x) { return x.id === id; })[0];
        if (sc && !sc.custom) { UI.sp = sc.sp; UI.ks = sc.ks; UI.fx = sc.fx; UI.rt = sc.rt; }
        var sd = box.querySelector('.pcx-sliders'); if (sd && id === 'custom') sd.open = true;
        var r = cur(); if (r) refreshStress(r); return;
      }
      var cp = t.closest('[data-cmp]');
      if (cp) { UI.cmp = cp.getAttribute('data-cmp'); var r2 = cur(); if (r2) { var cm = el('pcxCmp'); if (cm) { var tb = cm.querySelector('tbody'); Array.prototype.forEach.call(cm.querySelectorAll('tbody tr'), function (tr) { var b = tr.querySelector('[data-cmp]'); tr.classList.toggle('sel', !!b && b.getAttribute('data-cmp') === UI.cmp); }); } refreshRebal(r2); } return; }
      if (t.closest('#pcxApply')) { applyBlend(); return; }
      if (t.closest('#pcxUndo')) { undoBlend(); return; }
      if (t.closest('#pcSaveImg')) { savePng(); return; }
      if (t.closest('#pcShareNative')) { var r3 = cur(); if (r3) shareNative(r3); return; }
    });
    box.addEventListener('input', function (e) {
      var t = e.target;
      if (t.classList && t.classList.contains('pcx-sl')) {
        var k = t.getAttribute('data-sl'); UI[k] = parseFloat(t.value); UI.scn = 'custom';
        var r = cur(); if (r) refreshStress(r);
      } else if (t.id === 'pcxMix') {
        UI.mix = parseInt(t.value, 10); var lab = el('pcxMixV'); if (lab) lab.textContent = UI.mix + '%';
        var r2 = cur(); if (r2) { var rb = el('pcxRebal'); var after = rb && rb.querySelector('.pcx-after'); /* 슬라이더 위치 유지를 위해 하위 영역만 갱신 */
          var tmp = document.createElement('div'); tmp.innerHTML = rebalHtml(r2);
          ['.pcx-after', '.pcx-wchg'].forEach(function (sel) { var a = rb.querySelector(sel), b = tmp.querySelector(sel); if (a && b) a.innerHTML = b.innerHTML; }); }
      }
    });
    box.addEventListener('change', function (e) {
      if (e.target && e.target.id === 'pcxHideNames') { UI.hideNames = e.target.checked; var r = cur(); if (r) renderCard(r); }
    });
  }
  function applyBlend() {
    var p = CMP.filter(function (x) { return x.id === UI.cmp; })[0]; if (!p) return;
    var st = C.state;
    UI.undo = { holdings: st.holdings.map(function (h) { var c = {}; for (var k in h) if (Object.prototype.hasOwnProperty.call(h, k)) c[k] = h[k]; return c; }), mode: st.mode };
    var list = blendList(p.items, UI.mix / 100).filter(function (h) { return h.raw >= 0.05; });
    list.forEach(function (h) { h.raw = Math.round(h.raw * 10) / 10; });
    st.holdings = list; st.mode = 'pct'; C.syncModeBtns(); C.render(); C.run(false);
    C.toast('적용했습니다 — 입력창의 종목·비중이 바뀌었어요');
  }
  function undoBlend() {
    if (!UI.undo) return; var st = C.state;
    st.holdings = UI.undo.holdings; st.mode = UI.undo.mode; UI.undo = null; C.syncModeBtns(); C.render(); C.run(false);
    C.toast('이전 구성으로 되돌렸습니다');
  }

  window.PCX = { init: init, axes: axes, afterReport: afterReport, textLines: textLines, _analyze: analyze };
})();
