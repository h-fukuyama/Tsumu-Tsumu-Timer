/* デザインPoC 共通スクリプト
 * - Google Fonts と、ダークの3パターン(assets/variants.css)を読み込む
 * - 配色(mint / cafe / indigo)・フォント(keiki / kosho)・ライト/ダーク・パターン(none / a / b / c)を切り替える
 * - 選択は localStorage に保存し、全画面で共有する(保存できない場合は既定のまま)
 * - URLの ?theme=indigo&font=kosho&mode=dark&v=b で、その画面だけ上書きできる(比較ページ用)
 * 既定は、決定した方向(配色=古書 indigo / フォント=古書 kosho / モード=ダーク / パターン=B 薄明)。
 */
(function () {
  var KEY = 'study-timer-poc-v3';
  var DEFAULTS = { theme: 'indigo', font: 'kosho', mode: 'dark', variant: 'b' };
  var root = document.documentElement;

  function fromUrl(s) {
    var q = new URLSearchParams(location.search);
    ['theme', 'font', 'mode'].forEach(function (k) {
      if (q.get(k)) s[k] = q.get(k);
    });
    if (q.get('v')) s.variant = q.get('v');
    return s;
  }
  function load() {
    var s;
    try {
      s = Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem(KEY) || '{}'));
    } catch (e) {
      s = Object.assign({}, DEFAULTS);
    }
    return fromUrl(s);
  }
  function save(s) {
    try {
      localStorage.setItem(KEY, JSON.stringify(s));
    } catch (e) {
      /* 保存できなくても動作は続ける */
    }
  }
  var state = load();

  function apply() {
    root.setAttribute('data-theme', state.theme);
    root.setAttribute('data-font', state.font);
    root.setAttribute('data-mode', state.mode);
    root.setAttribute('data-variant', state.variant);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', getComputedStyle(root).getPropertyValue('--bg').trim());
  }
  apply();

  // ダークの3パターン(同じ階層の assets/variants.css)
  var base = (document.currentScript && document.currentScript.src) || '';
  var vlink = document.createElement('link');
  vlink.rel = 'stylesheet';
  vlink.href = base.replace(/theme\.js(\?.*)?$/, 'variants.css');
  document.head.appendChild(vlink);

  // フォント(日本語は必要な文字だけ分割配信される。display=swap で、読み込み前は代替フォントで表示)
  var link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href =
    'https://fonts.googleapis.com/css2?' +
    [
      'family=Zen+Kaku+Gothic+New:wght@400;500;700',
      'family=Zen+Maru+Gothic:wght@400;500;700',
      'family=Share+Tech+Mono',
      'family=Zen+Old+Mincho:wght@500;700',
      'family=Klee+One:wght@400;600',
      'family=Courier+Prime:wght@400;700',
    ].join('&') +
    '&display=swap';
  document.head.appendChild(link);

  // 切替パネル(画面の外側。幅860px以上のときだけ表示)
  function seg(title, key, options) {
    var wrap = document.createElement('div');
    var b = document.createElement('b');
    b.textContent = title;
    wrap.appendChild(b);
    var row = document.createElement('div');
    row.className = 'seg';
    options.forEach(function (o) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = o[1];
      btn.setAttribute('data-key', key);
      btn.setAttribute('data-val', o[0]);
      btn.addEventListener('click', function () {
        state[key] = o[0];
        save(state);
        apply();
        refresh();
      });
      row.appendChild(btn);
    });
    wrap.appendChild(row);
    return wrap;
  }
  var panel = document.createElement('div');
  panel.className = 'poc-switcher';
  panel.appendChild(seg('配色', 'theme', [['mint', 'ミント'], ['cafe', '純喫茶'], ['indigo', '古書']]));
  panel.appendChild(seg('フォント', 'font', [['keiki', '計器'], ['kosho', '古書']]));
  panel.appendChild(seg('モード', 'mode', [['light', 'ライト'], ['dark', 'ダーク']]));
  panel.appendChild(
    seg('ダークのパターン', 'variant', [['none', '現行'], ['a', 'A 深藍'], ['b', 'B 薄明'], ['c', 'C 硝子墨']]),
  );
  function refresh() {
    panel.querySelectorAll('button').forEach(function (btn) {
      btn.setAttribute('aria-pressed', String(state[btn.getAttribute('data-key')] === btn.getAttribute('data-val')));
    });
  }
  document.addEventListener('DOMContentLoaded', function () {
    document.body.appendChild(panel);
    refresh();
    apply();
  });

  // 他の画面で切り替えたときにも反映する(URLで指定した値は維持する)
  window.addEventListener('storage', function () {
    state = load();
    apply();
    refresh();
  });
})();
