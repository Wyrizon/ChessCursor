
(function () {
  'use strict';

  var PIECE_BASE = 'https://chessboardjs.com/img/chesspieces/wikipedia/';

  var S = {
    game: new Chess(),
    board: null,
    engine: null,
    ready: false,
    analyzing: false,
    orient: 'white',
    bestUCI: null,
    eval: 0,
    mate: false,
    mateN: 0,
    pvs: {},
    promo: null,
    auto: false,
    depth: 18,
    linesOpen: false,
    boardTheme: 'classic',
    uiTheme: 'dark',
    vizMode: 'arrow',
    autoDepth: true,
    counterStyle: 'solid',
    oppInfo: {
      lastClk: 0,
      moveCount: 0,
      timeSum: 0,
      acplSum: 0,
      pendingACPL: null
    }
  };

  
  var D = {};
  function q(id) { return document.getElementById(id); }
  function qa(sel) { return document.querySelectorAll(sel); }

  function cacheDom() {
    var ids = [
      'board','overlay-svg','eval-bar','eval-white','eval-label',
      'fen-input','load-fen','copy-fen',
      'analyze-btn','flip-btn','undo-btn','reset-btn',
      'results-empty','results','res-eval','hbar-fill','res-move','res-explain','res-depth',
      'toggle-lines','lines-arrow','lines-wrap','pv-1','pv-2','pv-3',
      'depth-range','depth-num','auto-analyze',
      'viz-arrow','viz-box','viz-circle',
      'promo-modal','promo-picks',
      'move-history',
      'res-turn',
      'auto-depth','counter-style-badge','prof-time','prof-acpl','fairness-badge',
      'splash-screen'
    ];
    ids.forEach(function (id) { D[id] = q(id); });
  }

  
  function bootEngine() {
    try {
      var blob = new Blob(
        ['importScripts("https://cdn.jsdelivr.net/npm/stockfish.js@10.0.2/stockfish.js");'],
        { type: 'application/javascript' }
      );
      S.engine = new Worker(URL.createObjectURL(blob));
    } catch (e) {
      try { S.engine = new Worker('https://cdn.jsdelivr.net/npm/stockfish.js@10.0.2/stockfish.js'); } catch (e2) { return; }
    }
    S.engine.onmessage = onMsg;
    S.engine.onerror = function () {};
    uci('uci');
  }

  function uci(c) { if (S.engine) S.engine.postMessage(c); }

  function onMsg(e) {
    var l = typeof e.data === 'string' ? e.data : '';
    if (l === 'uciok') { uci('isready'); return; }
    if (l === 'readyok') { S.ready = true; uci('setoption name MultiPV value 3'); return; }
    if (l.indexOf('info') === 0 && l.indexOf('score') > -1 && l.indexOf(' pv ') > -1) parseInfo(l);
    if (l.indexOf('bestmove') === 0) {
      S.bestUCI = l.split(' ')[1];
      S.analyzing = false;
      syncAnalyzeBtn();
      showBest();
      calcOpponentStats();
    }
  }

  function parseInfo(l) {
    function g(k) { var m = l.match(new RegExp('\\b' + k + '\\s+(\\S+)')); return m ? m[1] : null; }
    var depth = parseInt(g('depth')) || 0;
    var mpv = parseInt(g('multipv')) || 1;
    var sc = 0, im = false, mn = 0;
    if (l.indexOf('score mate') > -1) {
      im = true; mn = parseInt(l.match(/score mate (-?\d+)/)[1]);
      sc = mn > 0 ? 99999 : -99999;
    } else if (l.indexOf('score cp') > -1) {
      sc = parseInt(l.match(/score cp (-?\d+)/)[1]);
    }
    if (S.game.turn() === 'b') { sc = -sc; mn = -mn; }
    var pvm = l.match(/ pv (.+)/);
    var pvArr = pvm ? pvm[1].trim().split(/\s+/) : [];
    S.pvs[mpv] = { d: depth, s: sc, im: im, mn: mn, pv: pvArr };
    if (mpv === 1) {
      S.eval = sc; S.mate = im; S.mateN = mn;
      S.bestUCI = pvArr[0] || null;
      renderEval(sc, im, mn);
      D['res-depth'].textContent = depth + ' / ' + S.depth;
      if (S.analyzing) showBest();
    }
  }

  
  function initBoard() {
    S.board = Chessboard('board', {
      draggable: true,
      position: 'start',
      pieceTheme: PIECE_BASE + '{piece}.png',
      onDragStart: onDrag,
      onDrop: onDrop,
      onSnapEnd: onSnap,
      onMouseoverSquare: onOver,
      onMouseoutSquare: onOut,
    });
    window.addEventListener('resize', function () {
      S.board.resize();
      if (S.bestUCI) drawVisuals();
    });
    syncFen();
  }

  function onDrag(src, piece) {
    if (S.game.game_over()) return false;
    if (S.game.turn() === 'w' && piece.charAt(0) === 'b') return false;
    if (S.game.turn() === 'b' && piece.charAt(0) === 'w') return false;
    return true;
  }

  function onDrop(src, tgt) {
    clearHL(); clearOverlay();
    var p = S.game.get(src);
    
    var isOpponent = p && ((p.color === 'b' && S.orient === 'white') || (p.color === 'w' && S.orient === 'black'));
    if (isOpponent) {
      var now = Date.now();
      if (S.oppInfo.lastClk > 0) {
        S.oppInfo.timeSum += (now - S.oppInfo.lastClk);
        S.oppInfo.moveCount++;
      }
      S.oppInfo.pendingACPL = { eval: S.eval, mate: S.mate, mateN: S.mateN };
    }
    S.oppInfo.lastClk = Date.now(); 
    
    if (p && p.type === 'p') {
      var pr = p.color === 'w' ? '8' : '1';
      if (tgt.charAt(1) === pr) {
        S.promo = { f: src, t: tgt, c: p.color };
        showPromo(p.color);
        return;
      }
    }
    var mv = S.game.move({ from: src, to: tgt, promotion: 'q' });
    if (!mv) return 'snapback';
    afterMove();
  }

  function onSnap() { S.board.position(S.game.fen()); }
  function onOver(sq) {
    var mvs = S.game.moves({ square: sq, verbose: true });
    if (!mvs.length) return;
    hlSq(sq, 'hl-from');
    mvs.forEach(function (m) { hlSq(m.to, 'hl-to'); });
  }
  function onOut() { clearHL(); }
  function afterMove() {
    S.oppInfo.lastClk = Date.now();
    syncFen(); renderHistory(); clearOverlay();
    D['results-empty'].classList.remove('hidden');
    D['results'].classList.add('hidden');
    if (S.auto) analyze();
  }

  
  function showPromo(c) {
    var pcs = ['q','r','b','n'];
    var names = { q:'Queen', r:'Rook', b:'Bishop', n:'Knight' };
    var pre = c === 'w' ? 'w' : 'b';
    D['promo-picks'].innerHTML = pcs.map(function (p) {
      return '<button class="promo-btn" data-p="' + p + '" title="' + names[p] + '">' +
        '<img src="' + PIECE_BASE + pre + p.toUpperCase() + '.png" alt="' + names[p] + '">' +
        '</button>';
    }).join('');
    D['promo-modal'].classList.remove('hidden');
    D['promo-picks'].querySelectorAll('.promo-btn').forEach(function (btn) {
      btn.onclick = function () {
        var pp = btn.getAttribute('data-p');
        D['promo-modal'].classList.add('hidden');
        if (S.promo) {
          var mv = S.game.move({ from: S.promo.f, to: S.promo.t, promotion: pp });
          S.promo = null;
          S.board.position(S.game.fen());
          if (mv) afterMove();
        }
      };
    });
  }

  
  function analyze() {
    if (!S.ready) return;
    if (S.game.game_over()) { showEnd(); return; }
    S.analyzing = true; S.pvs = {};
    syncAnalyzeBtn(); clearOverlay();
    D['results-empty'].classList.add('hidden');
    D['results'].classList.remove('hidden');
    uci('stop');
    uci('position fen ' + S.game.fen());
    if (S.autoDepth) {
      uci('go movetime 2000');
    } else {
      uci('go depth ' + S.depth);
    }
  }
  function stopAnalysis() {
    uci('stop'); S.analyzing = false; syncAnalyzeBtn();
  }
  
  function applyCounterStyle() {
    if (!S.ready) return;
    if (S.counterStyle === 'aggro') uci('setoption name Contempt value 100');
    else if (S.counterStyle === 'drawish') uci('setoption name Contempt value -100');
    else uci('setoption name Contempt value 0');
  }

  function calcOpponentStats() {
    
    if (S.oppInfo.pendingACPL) {
      var oldE = S.oppInfo.pendingACPL;
      var newE = { eval: S.eval, mate: S.mate, mateN: S.mateN };
      var loss = 0;
      if (!oldE.mate && !newE.mate) {
        loss = S.orient === 'white' ? (newE.eval - oldE.eval) : (oldE.eval - newE.eval);
      }
      if (loss < 0) loss = 0;
      if (loss > 1000) loss = 1000;
      S.oppInfo.acplSum += loss;
      S.oppInfo.pendingACPL = null;
    }
    updateProfilerUI();
  }

  function updateProfilerUI() {
    if (S.oppInfo.moveCount === 0) return;
    var avgTime = S.oppInfo.timeSum / S.oppInfo.moveCount / 1000;
    var avgACPL = S.oppInfo.acplSum / S.oppInfo.moveCount;
    
    D['prof-time'].textContent = avgTime.toFixed(1) + 's';
    D['prof-acpl'].textContent = Math.round(avgACPL);
    
    
    var isSus = (avgACPL < 15 && avgTime > 2 && avgTime < 5); 
    var b = D['fairness-badge'];
    if (avgACPL < 20 && S.oppInfo.moveCount > 2) {
      b.textContent = isSus ? 'SUSPICIOUS' : 'STRONG';
      b.className = isSus ? 'badge sus' : 'badge fair';
    } else if (S.oppInfo.moveCount > 2) {
      b.textContent = 'FAIR / HUMAN';
      b.className = 'badge fair';
    }

    
    if (S.oppInfo.moveCount > 1) {
      var detected = 'solid';
      var badgeText = 'Solid (Neutral)';
      
      if (avgACPL > 50) { 
        detected = 'aggro'; badgeText = 'Aggressive (Anti-Passive)'; 
      } else if (avgACPL <= 50 && avgTime >= 3) {
        detected = 'drawish'; badgeText = 'Drawish (Anti-Aggro)';
      }
      
      if (S.counterStyle !== detected) {
        S.counterStyle = detected;
        applyCounterStyle();
      }
      if(D['counter-style-badge']) {
        D['counter-style-badge'].textContent = badgeText;
        D['counter-style-badge'].className = 'badge';
      }
    }
  }

  
  function renderEval(cp, im, mn) {
    var txt, cls;
    if (im) {
      txt = mn > 0 ? 'M' + Math.abs(mn) : '-M' + Math.abs(mn);
      cls = mn > 0 ? 'pos' : 'neg';
    } else {
      var v = (cp / 100).toFixed(1);
      txt = cp > 0 ? '+' + v : v;
      cls = cp > 15 ? 'pos' : cp < -15 ? 'neg' : 'eq';
    }
    D['res-eval'].textContent = txt;
    D['res-eval'].className = 'res-eval ' + cls;
    var pct = im ? (mn > 0 ? 97 : 3) : 50 + 50 * (2 / (1 + Math.exp(-0.004 * cp)) - 1);
    D['hbar-fill'].style.width = pct + '%';
    D['eval-white'].style.height = pct + '%';
    D['eval-label'].textContent = txt;
  }

  function showBest() {
    if (!S.bestUCI) return;
    var turnLabel = S.game.turn() === 'w' ? 'White to move' : 'Black to move';
    D['res-turn'].textContent = turnLabel;
    var f = S.bestUCI.substring(0, 2);
    var t = S.bestUCI.substring(2, 4);
    var pr = S.bestUCI.length > 4 ? S.bestUCI.charAt(4) : undefined;
    var tmp = new Chess(S.game.fen());
    var mo = tmp.move({ from: f, to: t, promotion: pr });
    D['res-move'].textContent = mo ? mo.san : S.bestUCI;
    D['res-explain'].textContent = explain(mo, tmp);
    drawVisuals();
    renderPVs();
  }

  function drawVisuals() {
    clearOverlay();
    if (!S.bestUCI) return;
    var f = S.bestUCI.substring(0, 2);
    var t = S.bestUCI.substring(2, 4);
    
    if (S.vizMode === 'arrow') {
      drawArrow(f, t, 'rgba(61,217,160,0.72)');
    } else if (S.vizMode === 'box') {
      hlSq(f, 'hl-best-from'); hlSq(t, 'hl-best-to');
    } else if (S.vizMode === 'circle') {
      drawCircle(f, 'rgba(124,110,245,0.5)'); drawCircle(t, 'rgba(61,217,160,0.55)');
    }
  }

  function renderPVs() {
    for (var i = 1; i <= 3; i++) {
      var el = D['pv-' + i];
      var info = S.pvs[i];
      if (!info || !info.pv.length) { el.innerHTML = ''; continue; }
      var et;
      if (info.im) { et = info.mn > 0 ? 'M' + Math.abs(info.mn) : '-M' + Math.abs(info.mn); }
      else { var vv = (info.s / 100).toFixed(1); et = info.s > 0 ? '+' + vv : vv; }
      el.innerHTML = '<span class="le">' + et + '</span> ' + pvToSAN(S.game.fen(), info.pv.slice(0, 10));
    }
  }

  function showEnd() {
    D['results-empty'].classList.add('hidden');
    D['results'].classList.remove('hidden');
    var m = 'Game over';
    if (S.game.in_checkmate()) m = S.game.turn() === 'w' ? 'Black wins by checkmate' : 'White wins by checkmate';
    else if (S.game.in_stalemate()) m = 'Draw by stalemate';
    else if (S.game.in_draw()) m = 'Draw';
    D['res-explain'].textContent = m;
    D['res-move'].textContent = '--';
  }

  
  function explain(mo, ga) {
    if (!mo) return 'Engine suggests this move.';
    var nm = { p:'pawn', n:'knight', b:'bishop', r:'rook', q:'queen', k:'king' };
    var pc = nm[mo.piece] || mo.piece;
    var pts = [];
    if (ga.in_checkmate()) return 'Checkmate. Game over.';
    if (ga.in_check()) pts.push(cap1(pc) + ' delivers check.');
    if (mo.captured) {
      var cn = nm[mo.captured];
      var vals = { pawn:1, knight:3, bishop:3, rook:5, queen:9 };
      var av = vals[pc] || 0, cv = vals[cn] || 0;
      if (cv > av) pts.push('Wins the ' + cn + ' (' + cv + ' pts) with the ' + pc + ' (' + av + ' pts).');
      else if (cv === av) pts.push('Trades ' + pc + ' for ' + cn + '.');
      else pts.push('Captures the ' + cn + '.');
    }
    if (mo.flags.indexOf('k') > -1) pts.push('Castles kingside for king safety.');
    if (mo.flags.indexOf('q') > -1) pts.push('Castles queenside for king safety.');
    if (mo.flags.indexOf('p') > -1) pts.push('Pawn promotes to ' + (nm[mo.promotion] || 'queen') + '.');
    var fk = findFork(ga, mo.to, mo.color);
    if (fk.length >= 2) { pts.push('Forks the ' + fk.map(function(t){return nm[t]}).join(' and ') + '.'); }
    if (!pts.length) {
      var c = S.eval;
      if (S.mate) pts.push(S.mateN > 0 ? 'Forced mate in ' + Math.abs(S.mateN) + '.' : 'Trying to delay mate.');
      else if (Math.abs(c) > 300) pts.push('Maintains decisive advantage.');
      else if (Math.abs(c) > 100) pts.push('Keeps a clear positional edge.');
      else pts.push('Strongest continuation. Improves ' + pc + ' activity.');
    }
    return pts.join(' ');
  }

  function findFork(g, sq, col) {
    var out = [];
    var atk = attacksFrom(g, sq);
    atk.forEach(function (s) {
      var p = g.get(s);
      if (p && p.color !== col && 'rqk'.indexOf(p.type) > -1) out.push(p.type);
    });
    return out;
  }

  function attacksFrom(g, sq) {
    var fen = g.fen(), res = [], fs = 'abcdefgh';
    for (var f = 0; f < 8; f++) for (var r = 1; r <= 8; r++) {
      var tgt = fs.charAt(f) + r;
      if (tgt === sq) continue;
      var t = new Chess(fen);
      var m = t.move({ from: sq, to: tgt, promotion: 'q' });
      if (m && m.from === sq) res.push(tgt);
    }
    return res;
  }

  
  function drawArrow(from, to, color) {
    var svg = D['overlay-svg'];
    var brd = D['board'];
    var w = brd.getBoundingClientRect().width;
    var ss = w / 8;
    var flip = S.orient === 'black';
    svg.setAttribute('viewBox', '0 0 ' + w + ' ' + w);
    var a = sqPx(from, ss, flip), b = sqPx(to, ss, flip);
    var dx = b.x - a.x, dy = b.y - a.y;
    var ang = Math.atan2(dy, dx);
    var hl = ss * 0.35, hw = ss * 0.22, sw = ss * 0.12;
    var px = Math.cos(ang + Math.PI / 2), py = Math.sin(ang + Math.PI / 2);
    var bx = b.x - hl * Math.cos(ang), by = b.y - hl * Math.sin(ang);
    var tx = b.x - hl * 0.3 * Math.cos(ang), ty = b.y - hl * 0.3 * Math.sin(ang);
    var pts = [
      (a.x + px * sw) + ',' + (a.y + py * sw),
      (bx + px * sw) + ',' + (by + py * sw),
      (bx + px * hw) + ',' + (by + py * hw),
      tx + ',' + ty,
      (bx - px * hw) + ',' + (by - py * hw),
      (bx - px * sw) + ',' + (by - py * sw),
      (a.x - px * sw) + ',' + (a.y - py * sw),
    ];
    var poly = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
    poly.setAttribute('points', pts.join(' '));
    poly.setAttribute('fill', color);
    poly.setAttribute('stroke', 'rgba(0,0,0,0.25)');
    poly.setAttribute('stroke-width', '1');
    poly.style.opacity = '1';
    svg.appendChild(poly);
  }

  function drawCircle(sq, color) {
    var svg = D['overlay-svg'];
    var w = D['board'].getBoundingClientRect().width;
    var ss = w / 8;
    var flip = S.orient === 'black';
    svg.setAttribute('viewBox', '0 0 ' + w + ' ' + w);
    var c = sqPx(sq, ss, flip);
    var circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    circle.setAttribute('cx', c.x);
    circle.setAttribute('cy', c.y);
    circle.setAttribute('r', ss * 0.42);
    circle.setAttribute('fill', 'none');
    circle.setAttribute('stroke', color);
    circle.setAttribute('stroke-width', ss * 0.06);
    circle.style.opacity = '1';
    svg.appendChild(circle);
  }

  function clearOverlay() { D['overlay-svg'].innerHTML = ''; clearHL(); }

  function sqPx(sq, ss, flip) {
    var c = sq.charCodeAt(0) - 97, r = parseInt(sq.charAt(1)) - 1;
    var x = flip ? 7 - c : c, y = flip ? r : 7 - r;
    return { x: x * ss + ss / 2, y: y * ss + ss / 2 };
  }

  function hlSq(sq, cls) {
    var el = document.querySelector('.square-' + sq);
    if (el) el.classList.add(cls);
  }
  function clearHL() {
    qa('.hl-from,.hl-to,.hl-best-from,.hl-best-to').forEach(function (el) {
      el.classList.remove('hl-from','hl-to','hl-best-from','hl-best-to');
    });
  }

  
  function pvToSAN(fen, moves) {
    var t = new Chess(fen), sans = [];
    moves.forEach(function (u) {
      var m = t.move({ from: u.substring(0,2), to: u.substring(2,4), promotion: u.length > 4 ? u.charAt(4) : undefined });
      if (m) sans.push(m.san); else return;
    });
    var out = '', bk = fen.indexOf(' b ') > -1, mn = parseInt(fen.split(' ')[5]) || 1;
    sans.forEach(function (s, i) {
      if (i === 0 && bk) { out += mn + '... ' + s + ' '; mn++; bk = false; }
      else if (!bk) { out += mn + '. ' + s + ' '; bk = true; }
      else { out += s + ' '; mn++; bk = false; }
    });
    return out.trim();
  }

  function syncFen() { D['fen-input'].value = S.game.fen(); }

  function renderHistory() {
    var h = S.game.history();
    if (!h.length) { D['move-history'].innerHTML = '<span class="muted">No moves yet</span>'; return; }
    var html = '';
    for (var i = 0; i < h.length; i += 2) {
      html += '<span class="mn">' + (Math.floor(i/2)+1) + '.</span>';
      html += '<span class="ms">' + h[i] + '</span>';
      if (h[i+1]) html += '<span class="ms">' + h[i+1] + '</span>';
    }
    D['move-history'].innerHTML = html;
  }

  function syncAnalyzeBtn() {
    if (S.analyzing) { D['analyze-btn'].textContent = 'Stop'; D['analyze-btn'].classList.add('running'); }
    else { D['analyze-btn'].textContent = 'Analyze'; D['analyze-btn'].classList.remove('running'); }
  }

  function cap1(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

  
  function setUI(name) {
    S.uiTheme = name;
    document.body.setAttribute('data-ui', name);
    qa('#ui-themes .chip').forEach(function (c) { c.classList.toggle('active', c.getAttribute('data-ui') === name); });
  }
  function setBoardTheme(name) {
    S.boardTheme = name;
    document.body.setAttribute('data-board', name);
    qa('#board-themes .chip').forEach(function (c) { c.classList.toggle('active', c.getAttribute('data-theme') === name); });
  }

  
  function bind() {
    D['analyze-btn'].addEventListener('click', function () { S.analyzing ? stopAnalysis() : analyze(); });
    D['flip-btn'].addEventListener('click', function () {
      S.orient = S.orient === 'white' ? 'black' : 'white';
      S.board.orientation(S.orient);
      if (S.bestUCI) drawVisuals();
    });
    D['undo-btn'].addEventListener('click', function () {
      S.game.undo(); S.board.position(S.game.fen());
      syncFen(); renderHistory(); clearOverlay();
    });
    D['reset-btn'].addEventListener('click', function () {
      S.game.reset(); S.board.position('start');
      syncFen(); renderHistory(); clearOverlay();
      D['results-empty'].classList.remove('hidden');
      D['results'].classList.add('hidden');
    });
    D['load-fen'].addEventListener('click', function () {
      var f = D['fen-input'].value.trim();
      if (!f) return;
      if (S.game.load(f)) { S.board.position(f); renderHistory(); clearOverlay(); }
      else { D['fen-input'].style.borderColor = '#f43f5e'; setTimeout(function(){D['fen-input'].style.borderColor='';},1200); }
    });
    D['copy-fen'].addEventListener('click', function () {
      navigator.clipboard.writeText(S.game.fen()).then(function () {
        D['copy-fen'].textContent = 'Done'; setTimeout(function(){D['copy-fen'].textContent='Copy';},900);
      });
    });
    D['depth-range'].addEventListener('input', function () {
      S.depth = parseInt(this.value); D['depth-num'].textContent = S.depth;
      if (S.autoDepth) { D['auto-depth'].checked = false; S.autoDepth = false; }
    });
    D['auto-depth'].addEventListener('change', function () { 
      S.autoDepth = this.checked; 
    });
    D['auto-analyze'].addEventListener('change', function () { S.auto = this.checked; });
    D['toggle-lines'].addEventListener('click', function () {
      S.linesOpen = !S.linesOpen;
      D['lines-wrap'].classList.toggle('hidden', !S.linesOpen);
      D['lines-arrow'].classList.toggle('open', S.linesOpen);
    });
    
    qa('input[name="viz-mode"]').forEach(function(radio) {
      radio.addEventListener('change', function () { 
        if(this.checked) {
          S.vizMode = this.value; 
          if (S.bestUCI) drawVisuals(); 
        }
      });
    });

    qa('#board-themes .chip').forEach(function (c) {
      c.addEventListener('click', function () { setBoardTheme(c.getAttribute('data-theme')); });
    });
    qa('#ui-themes .chip').forEach(function (c) {
      c.addEventListener('click', function () { setUI(c.getAttribute('data-ui')); });
    });
  }

  
  function init() {
    cacheDom();
    if(D['splash-screen']) {
      setTimeout(function() {
        D['splash-screen'].classList.add('fade-out');
        setTimeout(function() { D['splash-screen'].remove(); }, 800);
      }, 1500);
    }
    setUI('dark');
    setBoardTheme('classic');
    initBoard();
    bootEngine();
    setTimeout(applyCounterStyle, 500); 
    bind();
    renderHistory();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

