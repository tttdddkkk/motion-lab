/* モーション定義: ゲーム演出。会話シーンの上で、プレイヤーの操作に応える演出（docs/adr/0026）。motions.js が集めて MOTIONS にする。追加したら stories/motions.stories.js にも1行足す */
import { q, qa } from '../dom.js';
import { cancelAll, settle } from '../runtime.js';

/*
 * このカテゴリの共通の決まり（ADR 0026）
 * - 絵は素材（画像）を使う前提。デモでは差し替えられる「素材の枠」（.gm-asset）を置き、動きは枠ごとにかける
 * - デモは操作できる。押した瞬間に反応を返し（press）、決まる瞬間は少し止め（HIT_STOP）、成功は軽く、失敗は短く重く見せる
 * - 演出中にタップすると、終わりの状態まで飛ぶ（skip）。何度も見る演出を待たせない
 * - 時間はすべて ctx.dur を通す（再生速度の切り替えと、ストーリーのテストの早送りが効く）
 */

/* 決まる瞬間に止める時間（ヒットストップ）。強い場面ほど長くする */
const HIT_STOP = { light: 60, heavy: 120 };
/* 枠に吸い付く動き（少し行き過ぎて戻る） */
const SNAP = 'cubic-bezier(.3, 1.45, .6, 1)';
/* 色 */
const RED = '#ff5a5f';
const ACCENT = '#6ea8ff';
const TEXT = '#e8eaee';
const RING_OFF = '0 0 0 2px rgba(255, 90, 95, 0)';
const RING_RED = '0 0 0 2px rgba(255, 90, 95, 1)';
const GLOW_ON = '0 0 0 3px rgba(110, 168, 255, .9)';
const GLOW_OFF = '0 0 0 3px rgba(110, 168, 255, 0)';

/* 再生し直しで止めた待ち・アニメーションの例外は、止めただけなので握りつぶす */
const CANCELLED = Symbol('cancelled');
const ignoreStop = (/** @type {unknown} */ e) => {
  if (e !== CANCELLED && !(e instanceof DOMException && e.name === 'AbortError')) throw e;
};

/**
 * デモの道具一式。描き直すたびに作り直す（前の描画の待ちは、そのとき取り消す）。
 * @param {HTMLElement} root
 * @param {import('../types.js').Ctx} ctx
 */
function makeKit(root, ctx) {
  // 別のデモに描き換えられた（root がステージから外れた）か、一度文書に入ったあと外された（ストーリーの切り替えなど）ら false。
  // 文書に入る前（ストーリーの描画中）は生きているとみなす
  const stage = root.parentElement;
  let attached = false;
  const alive = () => {
    if (root.parentElement !== stage) return false;
    if (root.isConnected) attached = true;
    return root.isConnected || !attached;
  };
  /** @type {Set<{ fire: () => void, cancel: () => void }>} */
  const timers = new Set();
  /** @type {Set<Promise<unknown>>} */
  const active = new Set();
  let skipping = false;
  let disposed = false;
  const kit = {
    root,
    reduced: () => ctx.reduced(),
    $: (/** @type {string} */ selector) => q(root, selector),
    $$: (/** @type {string} */ selector) => qa(root, selector),
    /**
     * 再生速度を反映してアニメーションを作る。飛ばしている最中なら、すぐ終わりの状態にする
     * @param {Element} el
     * @param {Keyframe[]} frames
     * @param {number} ms
     * @param {{ delay?: number, easing?: string, fill?: FillMode, iterations?: number }} [extra]
     */
    a(el, frames, ms, { delay = 0, ...extra } = {}) {
      if (!alive()) throw CANCELLED;   // 描き換えられたら、残った演出はそこで止める
      const anim = el.animate(frames, { fill: 'both', ...extra, duration: ctx.dur(ms), delay: ctx.dur(delay) });
      if (skipping) anim.finish();
      return anim;
    },
    /** ms だけ待つ。描き直されたら CANCELLED で終わる。飛ばしている最中は待たない */
    wait(/** @type {number} */ ms) {
      if (skipping) return Promise.resolve();
      if (disposed || !alive()) return Promise.reject(CANCELLED);
      return new Promise((resolve, reject) => {
        const t = {
          fire: () => { clearTimeout(id); timers.delete(t); resolve(undefined); },
          cancel: () => { clearTimeout(id); timers.delete(t); reject(CANCELLED); },
        };
        const id = setTimeout(() => (alive() ? t.fire() : t.cancel()), ctx.dur(ms));
        timers.add(t);
      });
    },
    /** アニメーションがすべて終わるまで待つ */
    done: (/** @type {Animation[]} */ anims) => Promise.all(anims.map(x => x.finished)),
    /** 一続きの演出を始める。演出が続いている間は busy になり、タップで飛ばせる */
    play(/** @type {() => Promise<unknown>} */ fn) {
      const p = Promise.resolve().then(fn).catch(ignoreStop);
      active.add(p);
      p.then(() => active.delete(p));
      return p;
    },
    /** 要素の位置と大きさ（root から。変形の影響を受けない offset で測る） */
    pos(/** @type {HTMLElement} */ el) {
      let x = 0, y = 0;
      for (let n = /** @type {HTMLElement | null} */ (el); n && n !== root; n = /** @type {HTMLElement | null} */ (n.offsetParent)) {
        x += n.offsetLeft; y += n.offsetTop;
      }
      return { x, y, w: el.offsetWidth, h: el.offsetHeight, cx: x + el.offsetWidth / 2, cy: y + el.offsetHeight / 2 };
    },
    dispose() {
      disposed = true;
      [...timers].forEach(t => t.cancel());
      cancelAll(root);
    },
  };

  /* 演出中のタップは、操作ではなく「飛ばす」として扱う。演出が終わるまで、待ちとアニメーションを先送りし続ける */
  const skip = async () => {
    skipping = true;
    try {
      for (let i = 0; i < 100 && active.size; i++) {
        root.getAnimations({ subtree: true }).forEach(x => { if (Number.isFinite(Number(x.effect?.getComputedTiming().endTime))) x.finish(); });
        [...timers].forEach(t => t.fire());
        await new Promise(r => setTimeout(r, 0));
      }
    } finally {
      skipping = false;
    }
  };
  root.addEventListener('click', e => {
    if (!active.size) return;
    e.stopPropagation();
    e.preventDefault();
    skip();
  }, true);
  return kit;
}

/** @typedef {ReturnType<typeof makeKit>} Kit */

/**
 * ゲーム演出のデモの共通部分。
 * run は、描き直してから autoplay（操作の見本）を流し、すべての動きが終わるまで待つ。
 * init は描き直すたびに呼ばれ、操作（クリックなど）を結び付けて、autoplay が使う操作の関数を返す
 * @template T
 * @param {HTMLElement} stage
 * @param {import('../types.js').Ctx} ctx
 * @param {{ html: string, init: (k: Kit) => T, autoplay: (k: Kit, api: T) => Promise<unknown> }} spec
 */
function gameDemo(stage, ctx, { html, init, autoplay }) {
  /** @type {Kit | null} */
  let kit = null;
  const mount = () => {
    kit?.dispose();
    stage.innerHTML = `<div class="gm${ctx.reduced() ? ' is-reduced' : ''}">${html}<div class="gm-flash" aria-hidden="true"></div></div>`;
    const k = kit = makeKit(q(stage, '.gm'), ctx);
    return { k, api: init(k) };
  };
  mount();
  const run = async () => {
    const { k, api } = mount();
    await k.play(() => autoplay(k, api));
    await Promise.all(k.root.getAnimations({ subtree: true }).map(settle));
  };
  return { run };
}

/* ---- 素材の枠と、場面の部品 ---- */

/* 差し替える素材の枠。label は何の素材かを書く */
const asset = (/** @type {string} */ label, cls = '') => `<div class="gm-asset ${cls}"><span>${label}</span></div>`;
/* 背景とキャラの立ち絵（揺らすときは .gm-world ごと揺らす） */
const WORLD = `<div class="gm-world">${asset('背景', 'gm-bg')}${asset('キャラの立ち絵', 'gm-chara')}</div>`;
/* 名前つきの台詞枠 */
const talkBox = (/** @type {string} */ line, name = 'キャラ名') =>
  `<div class="gm-box"><span class="gm-name">${name}</span><p class="gm-line">${line}</p></div>`;

/* ---- 共通の反応 ---- */

/* 押した瞬間の反応（沈む）。pointerdown で呼ぶと、離すのを待たずに返せる */
const press = (/** @type {Kit} */ k, /** @type {Element} */ el) => k.a(el, k.reduced()
  ? [{ filter: 'brightness(1)' }, { filter: 'brightness(1.5)', offset: .3 }, { filter: 'brightness(1)' }]
  : [{ transform: 'scale(1)' }, { transform: 'scale(.92)', offset: .3 }, { transform: 'scale(1)' }],
180, { easing: 'ease-out', fill: 'none' });

/* 押した瞬間に沈め（pointerdown）、離したら action を一続きの演出として始める（click） */
const onTap = (/** @type {Kit} */ k, /** @type {HTMLElement} */ el, /** @type {() => Promise<unknown>} */ action) => {
  el.addEventListener('pointerdown', () => press(k, el));
  el.addEventListener('click', () => k.play(action));
};

/* 揺れ（だんだん小さくなる）。動きを減らすときは揺らさない */
const shake = (/** @type {Kit} */ k, /** @type {Element} */ el, px = 8, ms = 320) => (k.reduced() ? [] : [
  k.a(el, [0, -px, px * .8, -px * .5, px * .25, 0].map(x => ({ transform: `translateX(${x}px)` })), ms, { easing: 'linear', fill: 'none' }),
]);

/* 画面の白い光。動きを減らすときは光らせない */
const flash = (/** @type {Kit} */ k, peak = .7, ms = 220) => (k.reduced() ? [] : [
  k.a(k.$('.gm-flash'), [{ opacity: 0 }, { opacity: peak, offset: .15 }, { opacity: 0 }], ms, { easing: 'ease-out', fill: 'none' }),
]);

/* はじかれた枠: 赤い縁が出て消える（と、小さく揺れる） */
const refuse = (/** @type {Kit} */ k, /** @type {Element} */ el) => [
  ...shake(k, el, 5, 280),
  k.a(el, [{ boxShadow: RING_RED }, { boxShadow: RING_RED, offset: .5 }, { boxShadow: RING_OFF }], 450, { fill: 'none' }),
];

/* 枠に物が収まった手応え（一度沈んで戻る）。動きを減らすときは縁を光らせる */
const thunk = (/** @type {Kit} */ k, /** @type {Element} */ el) => k.a(el, k.reduced()
  ? [{ boxShadow: GLOW_ON }, { boxShadow: GLOW_OFF }]
  : [{ transform: 'scale(1)' }, { transform: 'scale(.93)', offset: .35 }, { transform: 'scale(1.03)', offset: .7 }, { transform: 'scale(1)' }],
220, { easing: 'ease-out', fill: 'none' });

/**
 * el を slot の中へ移し、元の位置から飛んで吸い付くように見せる（FLIP）。収まったら少し止めて手応えを返す（settle が false なら返さない）
 * @param {Kit} k
 * @param {HTMLElement} el
 * @param {HTMLElement} slot
 * @param {boolean} [settle]
 */
async function flyInto(k, el, slot, settle = true) {
  const from = k.pos(el);
  slot.append(el);
  const to = k.pos(el);
  await k.done([k.reduced()
    ? k.a(el, [{ opacity: 0 }, { opacity: 1 }], 200, { easing: 'linear', fill: 'none' })
    : k.a(el, [{ transform: `translate(${from.x - to.x}px, ${from.y - to.y}px)` }, { transform: 'translate(0, 0)' }], 300, { easing: SNAP, fill: 'none' })]);
  if (!settle) return;
  await k.wait(HIT_STOP.light);
  await k.done([thunk(k, slot)]);
}

/**
 * el が slot へ向かって飛び、はじかれて元の位置へ戻る（違う物を入れようとしたとき）
 * @param {Kit} k
 * @param {HTMLElement} el
 * @param {HTMLElement} slot
 */
async function bounceOff(k, el, slot) {
  if (k.reduced()) return k.done(refuse(k, slot));
  const from = k.pos(el), to = k.pos(slot);
  const dx = (to.cx - from.cx) * .85, dy = (to.cy - from.cy) * .85;
  const go = k.a(el, [
    { transform: 'translate(0, 0) rotate(0)', easing: 'ease-in' },
    { transform: `translate(${dx}px, ${dy}px) rotate(0)`, offset: .35, easing: 'cubic-bezier(.2, .8, .3, 1.2)' },
    { transform: `translate(${dx * .9}px, ${dy * .9}px) rotate(-8deg)`, offset: .45, easing: 'ease-out' },
    { transform: 'translate(0, 0) rotate(0)' },
  ], 560, { fill: 'none' });
  await k.wait(190);
  return k.done([go, ...refuse(k, slot)]);
}

/* ============================================================ */

/* 入手したものを中央で見せるときの大きさ（倍率） */
const BIG = 2.4;

/* 割合バー: 最初の値・危険になる値 */
const RATE = { start: 40, danger: 80 };

/** @type {import('../types.js').Motion[]} */
export const GAME_MOTIONS = [
  {
    id: 'rate-rise',
    cat: 'game',
    name: 'ゲージの上昇（小と大）',
    feel: '焦り・追い詰められる',
    use: 'ゲージが上がるとき。小さな増加と大きな増加で、上がり方を変える',
    ms: 160,
    msLabel: '小さな増加で上がる（大きな増加は溜め 250ms → 450ms）',
    easing: 'cubic-bezier(.3, 1.4, .5, 1)',
    desc: '右上のゲージ。「小」では即座に小さく上がり、増えた分が白く光ってから赤になり、バーが小さく震える。「大」では画面のふちが暗くなってバーが膨らみ（溜め）、一気に大きく上がって少し止まり、画面が揺れる。80%を超えると縁が3回脈打つ（動きを減らす設定では1回）。下のボタンで試せる。効果音の目安: 小は0ms、大は溜めの開始と、上がりきる約450ms後。 演出中にタップすると最後まで飛ばせる。自分で操作するときは「ループ」をオフにする。',
    setup: (stage, ctx) => gameDemo(stage, ctx, {
      html: `${WORLD}
        <div class="gm-vignette" aria-hidden="true"></div>
        <div class="gm-rate" role="meter" aria-label="ゲージ" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${RATE.start}">
          <span class="gm-rate-label">ゲージ</span><b class="gm-rate-num">${RATE.start}%</b>
          <div class="gm-rate-bar"><div class="gm-rate-fill" style="width: ${RATE.start}%"></div><div class="gm-rate-gain"></div></div>
        </div>
        <div class="gm-ctl"><button type="button" data-act="miss">小 +10</button><button type="button" data-act="pinch">大 +30</button><button type="button" data-act="reset">戻す</button></div>
        ${talkBox('テキストが入ります。')}`,
      init(k) {
        let value = RATE.start;
        const box = k.$('.gm-rate'), fill = k.$('.gm-rate-fill'), gain = k.$('.gm-rate-gain'), num = k.$('.gm-rate-num');
        const show = (/** @type {number} */ v) => {
          num.textContent = `${v}%`;
          box.setAttribute('aria-valuenow', String(v));
          box.classList.toggle('is-danger', v >= RATE.danger);
        };
        /* 増えた分を白く光らせてから、赤に落ち着かせる */
        const glowGain = (/** @type {number} */ from, /** @type {number} */ to) => {
          gain.style.left = `${from}%`;
          gain.style.width = `${to - from}%`;
          return k.a(gain, [{ opacity: 1, backgroundColor: '#fff' }, { opacity: 1, backgroundColor: RED, offset: .4 }, { opacity: 0, backgroundColor: RED }], 500, { fill: 'none' });
        };
        /* 80%を超えたら縁を脈打たせる（3回。動きを減らすときは点滅を抑えて1回） */
        const pulseIfDanger = (/** @type {number} */ v) => (v >= RATE.danger
          ? [k.a(box, [{ boxShadow: RING_OFF }, { boxShadow: RING_RED }, { boxShadow: RING_OFF }], 700, { iterations: k.reduced() ? 1 : 3, fill: 'none' })]
          : []);
        const miss = async () => {
          const from = value, to = value = Math.min(100, value + 10);
          fill.style.width = `${to}%`;
          show(to);
          await k.done([
            k.a(fill, [{ width: `${from}%` }, { width: `${to}%` }], 160, { easing: 'ease-out', fill: 'none' }),
            glowGain(from, to),
            k.a(num, k.reduced() ? [{ color: RED }, { color: TEXT }] : [{ transform: 'scale(1.3)', color: RED }, { transform: 'scale(1)', color: TEXT }], 260, { easing: 'ease-out', fill: 'none' }),
            ...shake(k, box, 4, 220),
            ...pulseIfDanger(to),
          ]);
        };
        const pinch = async () => {
          const from = value, to = value = Math.min(100, value + 30);
          const vignette = k.$('.gm-vignette');
          // 溜め: 画面のふちが暗くなり、バーが膨らむ
          k.a(vignette, [{ opacity: 0 }, { opacity: 1 }], 200, { easing: 'ease-out' });
          if (!k.reduced()) k.a(box, [{ transform: 'scale(1)' }, { transform: 'scale(1.15)' }], 220, { easing: 'cubic-bezier(.2, .8, .3, 1.3)' });
          await k.wait(250);
          // 一気に上がる。数字も刻んで追いかける
          fill.style.width = `${to}%`;
          const surge = k.a(fill, [{ width: `${from}%` }, { width: `${to}%` }], k.reduced() ? 300 : 450, { easing: k.reduced() ? 'linear' : 'cubic-bezier(.3, 1.4, .5, 1)', fill: 'none' });
          const glow = glowGain(from, to);
          for (let i = 1; i <= 6; i++) {
            await k.wait(70);
            show(Math.round(from + (to - from) * i / 6));
          }
          await k.done([surge]);
          // 上がりきった瞬間に止めて、揺らす
          await k.wait(HIT_STOP.heavy);
          await k.done([
            glow,
            ...flash(k, .35, 200),
            ...shake(k, k.$('.gm-world'), 10, 380),
            ...(k.reduced() ? [] : [k.a(box, [{ transform: 'scale(1.15)' }, { transform: 'scale(1)' }], 300, { easing: 'cubic-bezier(.3, 1.5, .6, 1)' })]),
            k.a(vignette, [{ opacity: 1 }, { opacity: 0 }], 500, { delay: 200, easing: 'ease-in' }),
            ...pulseIfDanger(to),
          ]);
        };
        const reset = async () => {
          const from = value;
          value = RATE.start;
          fill.style.width = `${value}%`;
          show(value);
          await k.done([k.a(fill, [{ width: `${from}%` }, { width: `${value}%` }], 300, { easing: 'ease-out', fill: 'none' })]);
        };
        const acts = { miss, pinch, reset };
        k.$$('.gm-ctl button').forEach(b => {
          onTap(k, b, acts[/** @type {'miss' | 'pinch' | 'reset'} */ (b.dataset.act)]);
        });
        return acts;
      },
      autoplay: async (k, { miss, pinch }) => {
        await k.wait(300);
        await miss();
        await k.wait(600);
        await pinch();
        await k.wait(500);
        await miss();
      },
    }),
    code: {
      css: `/* 増えた分（.gain）を白く光らせてから赤に落ち着かせる。幅は JS で書き換える */
.fill { transition: width .16s ease-out; }
.gain.is-new { animation: gain .5s both; }
@keyframes gain {
  from { background: #fff; opacity: 1; }
  40%  { background: #ff5a5f; opacity: 1; }
  to   { background: #ff5a5f; opacity: 0; }
}
/* 大きな増加: 溜めで膨らみ、上がりきったら戻る */
.rate.is-charging { transform: scale(1.15); transition: transform .22s cubic-bezier(.2, .8, .3, 1.3); }
.rate.is-surging .fill { transition: width .45s cubic-bezier(.3, 1.4, .5, 1); }
/* 80% 以上: 縁が脈打つ */
.rate.is-danger { animation: danger .7s 3; }
@keyframes danger {
  50% { box-shadow: 0 0 0 2px #ff5a5f; }
}`,
      waapi: `// 小さな増加: 即座に上げる
fill.style.width = to + '%';
fill.animate([{ width: from + '%' }, { width: to + '%' }], { duration: 160, easing: 'ease-out' });

// 大きな増加: 溜め（250ms）→ 一気に上げる → 少し止める → 揺らす
vignette.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, fill: 'forwards' });
rate.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.15)' }],
  { duration: 220, easing: 'cubic-bezier(.2, .8, .3, 1.3)', fill: 'forwards' });
await wait(250);
await fill.animate([{ width: from + '%' }, { width: to + '%' }],
  { duration: 450, easing: 'cubic-bezier(.3, 1.4, .5, 1)' }).finished;
await wait(120);   // ヒットストップ
world.animate([0, -10, 8, -5, 2.5, 0].map(x => ({ transform: \`translateX(\${x}px)\` })), { duration: 380 });`,
      reduced: `@media (prefers-reduced-motion: reduce) {
  /* 膨らませず、揺らさない。幅は一定の速さで変える。縁の脈打ちは点滅を抑えて1回にする */
  .rate.is-charging { transform: none; }
  .fill, .rate.is-surging .fill { transition: width .3s linear; }
  .rate.is-danger { animation-iteration-count: 1; }
}`
    }
  },

  {
    id: 'item-show',
    cat: 'game',
    name: 'アイテムを提示する（正解と不正解）',
    feel: '決定的・手応え',
    use: 'アイテムを選んで提示する。正解なら光が広がる派手な衝撃、不正解は横に揺れて無効になる',
    ms: 420,
    msLabel: 'アイテムの枠から中央に出るまで',
    easing: 'cubic-bezier(.2, .8, .2, 1.15)',
    desc: '下のアイテムから1つを選ぶと、その枠が持ち上がる。「提示」を押すと、選んだ物が一度沈んでから（溜め）中央へ大きく飛び出し、少し止まる。正しい物（B）なら、光の玉と輪がパァっと広がり、カードが膨らんで、画面が強く光って揺れ、立ち絵がのけぞる。違う物なら、その場で横に首を振るように揺れ、赤い縁が出て、色が沈んで消える（光らず動かず、無効な感じ）。効果音の目安: 提示0ms、着地約420ms（その後の止め120ms のあとに成否の音）。 演出中にタップすると最後まで飛ばせる。自分で操作するときは「ループ」をオフにする。',
    setup: (stage, ctx) => gameDemo(stage, ctx, {
      html: `${WORLD}
        <div class="gm-tray">
          ${['A', 'B', 'C'].map(x => `<button type="button" class="gm-thumb" data-item="${x}">${asset(`アイテム ${x}`)}</button>`).join('')}
          <button type="button" class="gm-show-btn">提示</button>
        </div>
        <div class="gm-burst" aria-hidden="true"></div><div class="gm-burst-ring" aria-hidden="true"></div>
        <div class="gm-card" aria-hidden="true">${asset('アイテムの画像')}</div>
        ${talkBox('テキストが入ります。')}`,
      init(k) {
        /** @type {HTMLElement | null} */
        let picked = null;
        const card = k.$('.gm-card'), line = k.$('.gm-line'), chara = k.$('.gm-chara');
        const select = (/** @type {HTMLElement} */ thumb) => {
          picked?.classList.remove('is-picked');
          picked = thumb;
          thumb.classList.add('is-picked');
        };
        const show = async () => {
          if (!picked) return;
          const from = k.pos(picked), to = k.pos(card);
          const start = `translate(${from.cx - to.cx}px, ${from.cy - to.cy}px) scale(${from.w / to.w})`;
          const label = card.querySelector('span');
          if (label) label.textContent = `アイテム ${picked.dataset.item} の画像`;
          // 溜め（一度沈む）→ 中央へ飛び出して少し大きく → 収まる
          await k.done([k.reduced()
            ? k.a(card, [{ opacity: 0 }, { opacity: 1 }], 200, { easing: 'linear' })
            : k.a(card, [
              { transform: start, opacity: 1 },
              { transform: start.replace('scale', 'translateY(6px) scale'), opacity: 1, offset: .2, easing: 'cubic-bezier(.2, .8, .2, 1.15)' },
              { transform: 'translate(0, 0) scale(1.08)', opacity: 1, offset: .8 },
              { transform: 'translate(0, 0) scale(1)', opacity: 1 },
            ], 420)]);
          await k.wait(HIT_STOP.heavy);
          if (picked.dataset.item === 'B') {
            line.textContent = '（正解のときのテキスト）';
            const burst = k.$('.gm-burst'), ring = k.$('.gm-burst-ring');
            // 正解: 光がパァっと広がる（光の玉・輪・カードの膨らみ・強いフラッシュ・揺れを同時に）
            await k.done([
              ...flash(k, 1, 360),
              ...shake(k, k.$('.gm-world'), 16, 480),
              k.a(burst, k.reduced()
                ? [{ opacity: 0 }, { opacity: .9, offset: .2 }, { opacity: 0 }]
                : [{ transform: 'scale(.3)', opacity: 0 }, { transform: 'scale(1.4)', opacity: 1, offset: .25 }, { transform: 'scale(3)', opacity: 0 }], 650, { easing: 'ease-out', fill: 'none' }),
              ...(k.reduced() ? [] : [
                k.a(ring, [{ transform: 'scale(.5)', opacity: 1 }, { transform: 'scale(3.2)', opacity: 0 }], 600, { easing: 'cubic-bezier(.1, .7, .3, 1)', fill: 'none' }),
                k.a(card, [{ transform: 'scale(1)' }, { transform: 'scale(1.22)', offset: .25 }, { transform: 'scale(1)' }], 420, { easing: 'ease-out', fill: 'none' }),
              ]),
              k.a(card, [{ boxShadow: '0 0 0 0 rgba(255, 210, 63, .95)' }, { boxShadow: '0 0 0 26px rgba(255, 210, 63, 0)' }], 600, { fill: 'none' }),
              k.a(chara, k.reduced()
                ? [{ filter: 'brightness(1.6)' }, { filter: 'brightness(1)' }]
                : [{ transform: 'translateX(0) skewX(0)' }, { transform: 'translateX(10px) skewX(-4deg)', offset: .2 }, { transform: 'translateX(0) skewX(0)' }], 500, { easing: 'ease-out', fill: 'none' }),
            ]);
            await k.wait(500);
            await k.done([k.a(card, [{ opacity: 1 }, { opacity: 0 }], 200, { fill: 'forwards' })]);
          } else {
            line.textContent = '（不正解のときのテキスト）';
            // 不正解: その場で横に首を振るように揺れ、色が沈んで消える（動かない・光らない＝無効）
            await k.done(k.reduced()
              ? [...refuse(k, card), k.a(card, [{ opacity: 1 }, { opacity: 0 }], 200, { delay: 400 })]
              : [
                k.a(card, [-18, 18, -14, 14, -8, 8, 0].map(x => ({ transform: `translateX(${x}px)` })), 380, { easing: 'linear', fill: 'none' }),
                k.a(card, [{ boxShadow: RING_RED }, { boxShadow: RING_RED, offset: .6 }, { boxShadow: RING_OFF }], 500, { fill: 'none' }),
                k.a(card, [{ filter: 'grayscale(0) brightness(1)', opacity: 1 }, { filter: 'grayscale(1) brightness(.6)', opacity: 1, offset: .3 }, { filter: 'grayscale(1) brightness(.6)', opacity: 0 }], 700, { fill: 'forwards' }),
              ]);
          }
        };
        k.$$('.gm-thumb').forEach(t => {
          t.addEventListener('pointerdown', () => press(k, t));
          t.addEventListener('click', () => select(t));
        });
        const btn = k.$('.gm-show-btn');
        onTap(k, btn, show);
        return { select, show, pressBtn: () => press(k, btn), thumbs: k.$$('.gm-thumb') };
      },
      autoplay: async (k, { select, show, pressBtn, thumbs }) => {
        for (const i of [0, 1]) {
          await k.wait(400);
          press(k, thumbs[i]);
          select(thumbs[i]);
          await k.wait(350);
          pressBtn();
          await show();
          await k.wait(400);
        }
      },
    }),
    code: {
      css: `/* 選んだ枠は持ち上げる（押した瞬間は scale(.92) に沈める） */
.thumb.is-picked { transform: translateY(-6px); box-shadow: 0 0 0 2px #6ea8ff; transition: transform .12s ease-out; }
/* 提示: アイテムの枠の位置（--from）から、溜めてから中央へ */
.card.is-shown { animation: show .42s both; }
@keyframes show {
  from { transform: var(--from); }
  20%  { transform: var(--from) translateY(6px); animation-timing-function: cubic-bezier(.2, .8, .2, 1.15); }
  80%  { transform: translate(0, 0) scale(1.08); }
  to   { transform: translate(0, 0) scale(1); }
}
/* 正解: 光の玉と輪が広がり、カードが膨らむ */
.burst { animation: burst .65s ease-out; }
@keyframes burst { from { transform: scale(.3); opacity: 0; } 25% { transform: scale(1.4); opacity: 1; } to { transform: scale(3); opacity: 0; } }
.ring { animation: ring .6s cubic-bezier(.1, .7, .3, 1); }
@keyframes ring { from { transform: scale(.5); } to { transform: scale(3.2); opacity: 0; } }
.card.is-correct { animation: pop .42s ease-out; }
@keyframes pop { 25% { transform: scale(1.22); } }
/* 不正解: その場で横に揺れ、色が沈んで消える */
.card.is-refused { animation: no .38s linear, dim .7s forwards; }
@keyframes no { 17% { transform: translateX(-18px); } 33% { transform: translateX(18px); } 50% { transform: translateX(-14px); } 67% { transform: translateX(14px); } 83% { transform: translateX(-8px); } }
@keyframes dim { 30%, 70% { filter: grayscale(1) brightness(.6); } to { filter: grayscale(1) brightness(.6); opacity: 0; } }`,
      waapi: `// アイテムの枠の中心と、中央のカードの中心の差
const start = \`translate(\${fx - cx}px, \${fy - cy}px) scale(\${thumbW / cardW})\`;
await card.animate([
  { transform: start },
  { transform: start + ' translateY(6px)', offset: .2, easing: 'cubic-bezier(.2, .8, .2, 1.15)' },
  { transform: 'translate(0, 0) scale(1.08)', offset: .8 },
  { transform: 'translate(0, 0) scale(1)' }
], { duration: 420, fill: 'both' }).finished;
await wait(120);   // ヒットストップ
if (correct) {
  flashLayer.animate([{ opacity: 0 }, { opacity: 1, offset: .15 }, { opacity: 0 }], { duration: 360 });
  burst.animate([{ transform: 'scale(.3)', opacity: 0 }, { transform: 'scale(1.4)', opacity: 1, offset: .25 }, { transform: 'scale(3)', opacity: 0 }], { duration: 650, easing: 'ease-out' });
  ring.animate([{ transform: 'scale(.5)', opacity: 1 }, { transform: 'scale(3.2)', opacity: 0 }], { duration: 600 });
  card.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.22)', offset: .25 }, { transform: 'scale(1)' }], { duration: 420 });
  world.animate([0, -16, 13, -8, 4, 0].map(x => ({ transform: \`translateX(\${x}px)\` })), { duration: 480 });
} else {
  // その場で横に揺らし、色を沈めて消す
  card.animate([-18, 18, -14, 14, -8, 8, 0].map(x => ({ transform: \`translateX(\${x}px)\` })), { duration: 380 });
  card.animate([{ filter: 'none' }, { filter: 'grayscale(1) brightness(.6)', offset: .3 }, { filter: 'grayscale(1) brightness(.6)', opacity: 0 }], { duration: 700, fill: 'forwards' });
}`,
      reduced: `@media (prefers-reduced-motion: reduce) {
  /* 飛ばさず、中央に不透明度だけで出す。成否は光（成功）と赤い縁（失敗）で示す */
  .thumb.is-picked { transform: none; }
  .card.is-shown { animation: card-fade .2s linear both; }
  .card.is-refused { animation: refused-ring .45s, card-out .2s .4s forwards; }
}
@keyframes card-fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes card-out { to { opacity: 0; } }
@keyframes refused-ring { 0%, 50% { box-shadow: 0 0 0 2px #ff5a5f; } }`
    }
  },

  {
    id: 'meaning-slots',
    cat: 'game',
    name: '2つの空欄を埋めて照合する',
    feel: '謎解き・カチッとはまる',
    use: '答えを2つ選んで空欄にはめ込み、埋めたあとにまとめて正解・不正解を判定する',
    ms: 300,
    msLabel: '候補が空欄に吸い付くまで',
    easing: SNAP,
    desc: '問題文のキーワードを選ぶと、キーワードが弾み、その位置から2つの空欄が左右に開く。候補を押すと、正解かどうかに関係なく、空いている空欄へ飛んで少し行き過ぎてから吸い付き、空欄が一度沈む（手応え）。2つとも埋まると照合に入る。2つの空欄が縮みながら光を溜め（溜め）、少し止まってから結果が出る。どちらも正解なら、空欄が線でつながり、画面が光って「完成」が押し付けられるように出る。外れがあれば、外れた空欄だけが赤く横に震えて「不一致」が出て、外れた候補が元の位置へ戻る（正解の空欄は埋まったまま）。効果音の目安: 吸い付き約300ms、溜めの開始、結果は止めの120ms後。 演出中にタップすると最後まで飛ばせる。自分で操作するときは「ループ」をオフにする。',
    setup: (stage, ctx) => gameDemo(stage, ctx, {
      html: `${asset('背景', 'gm-bg')}
        <p class="gm-sentence">問題文の<button type="button" class="gm-word">キーワード</button>を選ぶ</p>
        <div class="gm-pair">
          <div class="gm-side" data-want="候補 B"><small>空欄 1</small><div class="gm-drop"></div></div>
          <div class="gm-join" aria-hidden="true"></div>
          <div class="gm-side" data-want="候補 D"><small>空欄 2</small><div class="gm-drop"></div></div>
        </div>
        <b class="gm-done" aria-hidden="true">完成</b>
        <div class="gm-chips">${['候補 A', '候補 B', '候補 C', '候補 D'].map(x => `<button type="button" class="gm-chip">${x}</button>`).join('')}</div>
        ${talkBox('キーワードを選んで、候補を空欄に入れてください。')}`,
      init(k) {
        let opened = false;
        const word = k.$('.gm-word'), sides = k.$$('.gm-side');
        const open = async () => {
          if (opened) return;
          opened = true;
          word.classList.add('is-chosen');
          const w = k.pos(word);
          await k.done([
            k.a(word, k.reduced() ? [{ backgroundColor: 'transparent' }, { backgroundColor: ACCENT }] : [{ transform: 'scale(1)' }, { transform: 'scale(1.25)', offset: .4 }, { transform: 'scale(1)' }], 240, { easing: 'ease-out', fill: 'none' }),
            // 2つの空欄は、キーワードの位置から左右に開く
            ...sides.map((side, i) => {
              const s = k.pos(side);
              return k.reduced()
                ? k.a(side, [{ opacity: 0 }, { opacity: 1 }], 200, { delay: i * 60, easing: 'linear' })
                : k.a(side, [{ transform: `translate(${w.cx - s.cx}px, ${w.cy - s.cy}px) scale(.3)`, opacity: 0 }, { transform: 'translate(0, 0) scale(1)', opacity: 1 }], 320, { delay: 80 + i * 60, easing: SNAP });
            }),
            ...k.$$('.gm-chip').map((chip, i) => k.a(chip, k.reduced()
              ? [{ opacity: 0 }, { opacity: 1 }]
              : [{ transform: 'translateY(12px)', opacity: 0 }, { transform: 'translateY(0)', opacity: 1 }], 220, { delay: 200 + i * 50, easing: 'ease-out' })),
          ]);
        };
        let judging = false;
        const tray = k.$('.gm-chips'), stamp = k.$('.gm-done');
        // 照合: 溜め → 止め → 結果（正解は光って完成、外れは外れた空欄だけ赤く横に震えて候補が戻る）
        const judge = async () => {
          if (judging) return;
          judging = true;
          await k.wait(HIT_STOP.light);
          await k.done(sides.map(s => k.a(s, k.reduced()
            ? [{ boxShadow: GLOW_OFF }, { boxShadow: GLOW_ON }]
            : [{ transform: 'scale(1)', boxShadow: GLOW_OFF }, { transform: 'scale(.94)', boxShadow: GLOW_ON, offset: .7 }, { transform: 'scale(.94)', boxShadow: GLOW_ON }], 700, { easing: 'ease-in', fill: 'none' })));
          await k.wait(HIT_STOP.heavy);
          const ok = sides.map(s => s.querySelector('.gm-chip')?.textContent === s.dataset.want);
          if (ok.every(Boolean)) {
            await k.done([
              k.a(k.$('.gm-join'), k.reduced() ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: 'scaleX(0)', opacity: 1 }, { transform: 'scaleX(1)', opacity: 1 }], 220, { easing: 'ease-out' }),
              ...flash(k, .6, 260),
              ...sides.map(s => k.a(s, [{ boxShadow: GLOW_ON }, { boxShadow: GLOW_OFF }], 600, { delay: 120, fill: 'none' })),
              k.a(stamp, k.reduced() ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: 'scale(1.8) rotate(-8deg)', opacity: 0 }, { transform: 'scale(1) rotate(-8deg)', opacity: 1 }], 260, { delay: 180, easing: 'cubic-bezier(.5, 0, .9, .5)' }),
            ]);
            return;
          }
          stamp.textContent = '不一致';
          stamp.classList.add('is-ng');
          await k.done([
            ...sides.flatMap((s, i) => (ok[i]
              ? [k.a(s, [{ boxShadow: GLOW_ON }, { boxShadow: GLOW_OFF }], 400, { fill: 'none' })]
              : [...shake(k, s, 10, 360), k.a(s, [{ boxShadow: RING_RED }, { boxShadow: RING_RED, offset: .5 }, { boxShadow: RING_OFF }], 450, { fill: 'none' })])),
            k.a(stamp, k.reduced() ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: 'scale(1.5) rotate(-8deg)', opacity: 0 }, { transform: 'scale(1) rotate(-8deg)', opacity: 1 }], 200, { easing: 'ease-in' }),
          ]);
          await k.wait(450);
          await k.done([k.a(stamp, [{ opacity: 1 }, { opacity: 0 }], 150, { fill: 'forwards' })]);
          stamp.classList.remove('is-ng');
          stamp.textContent = '完成';
          await Promise.all(sides.flatMap((s, i) => {
            const chip = /** @type {HTMLElement | null} */ (s.querySelector('.gm-chip'));
            return !ok[i] && chip ? [flyInto(k, chip, tray, false)] : [];
          }));
          judging = false;
        };
        const pick = async (/** @type {HTMLElement} */ chip) => {
          if (!opened || judging || chip.closest('.gm-drop')) return;
          const side = sides.find(s => !s.querySelector('.gm-chip'));
          if (!side) return;
          await flyInto(k, chip, /** @type {HTMLElement} */ (side.querySelector('.gm-drop')));
          if (sides.every(s => s.querySelector('.gm-chip'))) await judge();
        };
        onTap(k, word, open);
        const chips = k.$$('.gm-chip');
        chips.forEach(chip => {
          onTap(k, chip, () => pick(chip));
        });
        return { open, pick, chips };
      },
      autoplay: async (k, { open, pick, chips }) => {
        await k.wait(400);
        await open();
        // 1回目: 1つ目の空欄に外れを入れて不一致 → 2回目: 正しい候補で完成
        for (const i of [0, 3, 1]) {
          await k.wait(450);
          press(k, chips[i]);
          await pick(chips[i]);
        }
      },
    }),
    code: {
      css: `/* 候補が空欄に吸い付く: 元の位置との差（--dx, --dy）から 0 へ。少し行き過ぎて戻る */
.chip.is-landing { animation: land .3s cubic-bezier(.3, 1.45, .6, 1); }
@keyframes land { from { transform: translate(var(--dx), var(--dy)); } }
/* 照合の溜め: 2つの空欄が縮みながら光を溜める */
.drop.is-checking { animation: charge .7s ease-in; }
@keyframes charge {
  from { transform: scale(1); box-shadow: none; }
  70%, to { transform: scale(.94); box-shadow: 0 0 0 3px rgba(110, 168, 255, .9); }
}
/* 結果 外れ: 外れた空欄だけ、赤い縁で横に震える */
.drop.is-ng { animation: no .36s linear, ring .45s; }
@keyframes no { 20% { transform: translateX(-10px); } 40% { transform: translateX(8px); } 60% { transform: translateX(-5px); } 80% { transform: translateX(2px); } }
@keyframes ring { 0%, 50% { box-shadow: 0 0 0 2px #ff5a5f; } }
/* 結果 正解: 線が中央から伸び、文字が押し付けられる */
.join { transform-origin: center; animation: join .22s ease-out both; }
@keyframes join { from { transform: scaleX(0); } }
.done { animation: stamp .26s cubic-bezier(.5, 0, .9, .5) .18s both; }
@keyframes stamp { from { transform: scale(1.8) rotate(-8deg); opacity: 0; } to { transform: rotate(-8deg); } }`,
      waapi: `// 2つとも埋まったら照合: 溜め → 止め → 結果
await Promise.all(drops.map(d => d.animate([
  { transform: 'scale(1)', boxShadow: 'none' },
  { transform: 'scale(.94)', boxShadow: '0 0 0 3px rgba(110, 168, 255, .9)', offset: .7 },
  { transform: 'scale(.94)', boxShadow: '0 0 0 3px rgba(110, 168, 255, .9)' }
], { duration: 700, easing: 'ease-in' }).finished));
await wait(120);   // ヒットストップ
drops.forEach((d, i) => {
  if (ok[i]) return;
  // 外れた空欄だけ、横に揺らして赤い縁を出す
  d.animate([0, -10, 8, -5, 2, 0].map(x => ({ transform: \`translateX(\${x}px)\` })), { duration: 360 });
  d.animate([{ boxShadow: '0 0 0 2px #ff5a5f' }, { boxShadow: '0 0 0 2px #ff5a5f', offset: .5 }, { boxShadow: 'none' }], { duration: 450 });
});`,
      reduced: `@media (prefers-reduced-motion: reduce) {
  /* 飛ばさず、空欄の中に不透明度で出す。溜めと結果は縁で示す（溜めは青、外れは赤） */
  .chip.is-landing { animation: chip-fade .2s linear; }
  .drop.is-checking { animation: drop-glow .7s ease-in both; }
  .drop.is-ng { animation: ng-ring .45s; }
  .join { animation: join-fade .22s both; }
  .done { animation: join-fade .26s .18s both; }
}
@keyframes chip-fade { from { opacity: 0; } }
@keyframes drop-glow { from { box-shadow: none; } to { box-shadow: 0 0 0 3px rgba(110, 168, 255, .9); } }
@keyframes ng-ring { 0%, 50% { box-shadow: 0 0 0 2px #ff5a5f; } }
@keyframes join-fade { from { opacity: 0; } }`
    }
  },

  {
    id: 'cut-in',
    cat: 'game',
    name: 'カットイン',
    feel: '衝撃・決め台詞',
    use: '必殺技、割り込み、決め台詞など、流れを断ち切る瞬間',
    ms: 180,
    msLabel: '帯が画面に入るまで',
    easing: 'cubic-bezier(.2, .9, .3, 1)',
    desc: 'ボタンを押すと、押した瞬間に沈み、画面が暗くなって止まる。斜めの帯が右から一気に入り、帯の中の立ち絵が少し遅れて滑り込み（奥行き）、言葉が大きな状態から叩きつけられる。帯が入りきった瞬間に画面が光って揺れる。帯の中の集中線は流れ続け、0.7秒見せてから左へ抜ける。効果音の目安: 押下0ms、帯の着地約180ms。 演出中にタップすると最後まで飛ばせる。自分で操作するときは「ループ」をオフにする。',
    setup: (stage, ctx) => gameDemo(stage, ctx, {
      html: `${WORLD}
        <div class="gm-dim" aria-hidden="true"></div>
        <div class="gm-cut" aria-hidden="true">
          <div class="gm-cut-band"></div>
          ${asset('キャラの立ち絵（決めポーズ）', 'gm-cut-chara')}
          <b class="gm-cut-word">決め台詞！</b>
        </div>
        <button type="button" class="gm-cut-btn">カットイン</button>
        ${talkBox('テキストが入ります。')}`,
      init(k) {
        const btn = k.$('.gm-cut-btn');
        const cut = async () => {
          const dim = k.$('.gm-dim'), band = k.$('.gm-cut-band'), chara = k.$('.gm-cut-chara'), word = k.$('.gm-cut-word');
          const r = k.reduced();
          // 暗くして止める → 帯 → 立ち絵（遅れて）→ 言葉
          k.a(dim, [{ opacity: 0 }, { opacity: .55 }], 90, { easing: 'linear' });
          await k.wait(90);
          const enter = [
            k.a(band, r ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: 'translateX(110%)' }, { transform: 'translateX(0)' }], 180, { easing: 'cubic-bezier(.2, .9, .3, 1)' }),
            k.a(chara, r ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: 'translateX(-70%)', opacity: 0 }, { transform: 'translateX(0)', opacity: 1 }], 260, { delay: 40, easing: 'cubic-bezier(.2, .9, .3, 1)' }),
            k.a(word, r ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: 'scale(1.9)', opacity: 0 }, { transform: 'scale(.95)', opacity: 1, offset: .7 }, { transform: 'scale(1)', opacity: 1 }], 220, { delay: 140, easing: 'ease-out' }),
          ];
          // 集中線は見せている間ずっと流す（動きを減らすときは止めておく）
          const lines = r ? [] : [k.a(band, [{ backgroundPosition: '0 0' }, { backgroundPosition: '-240px 0' }], 1100, { easing: 'linear', fill: 'none' })];
          await k.wait(180);
          await k.done([...enter, ...flash(k, .6, 200), ...shake(k, k.$('.gm-world'), 10, 360)]);
          await k.wait(700);
          await k.done([
            ...lines,
            ...[band, chara, word].map(el => k.a(el, r ? [{ opacity: 1 }, { opacity: 0 }] : [{ transform: 'translateX(0)', opacity: 1 }, { transform: 'translateX(-110%)', opacity: 1 }], 160, { easing: 'ease-in' })),
            k.a(dim, [{ opacity: .55 }, { opacity: 0 }], 200, { easing: 'linear' }),
          ]);
        };
        onTap(k, btn, cut);
        return { cut, pressBtn: () => press(k, btn) };
      },
      autoplay: async (k, { cut, pressBtn }) => {
        await k.wait(400);
        pressBtn();
        await cut();
      },
    }),
    code: {
      css: `/* 帯は親（.cut）で斜めにしておき、中身だけを動かす */
.cut { transform: rotate(-6deg); }
.is-cutting .dim  { animation: dim .09s linear both; }
.is-cutting .band { animation: band-in .18s cubic-bezier(.2, .9, .3, 1) .09s both, lines 1.1s linear .09s; }
.is-cutting .cut-chara { animation: chara-in .26s cubic-bezier(.2, .9, .3, 1) .13s both; }
.is-cutting .cut-word  { animation: word-in .22s ease-out .23s both; }
@keyframes dim     { to { opacity: .55; } }
@keyframes band-in { from { transform: translateX(110%); } }
@keyframes chara-in { from { transform: translateX(-70%); opacity: 0; } }
@keyframes word-in {
  from { transform: scale(1.9); opacity: 0; }
  70%  { transform: scale(.95); opacity: 1; }
}
/* 帯の集中線（repeating-linear-gradient）を流す */
@keyframes lines { to { background-position: -240px 0; } }`,
      waapi: `dim.animate([{ opacity: 0 }, { opacity: .55 }], { duration: 90, fill: 'forwards' });
await wait(90);   // 暗くして止める
band.animate([{ transform: 'translateX(110%)' }, { transform: 'translateX(0)' }],
  { duration: 180, easing: 'cubic-bezier(.2, .9, .3, 1)', fill: 'both' });
chara.animate([{ transform: 'translateX(-70%)', opacity: 0 }, { transform: 'translateX(0)', opacity: 1 }],
  { duration: 260, delay: 40, easing: 'cubic-bezier(.2, .9, .3, 1)', fill: 'both' });
word.animate([
  { transform: 'scale(1.9)', opacity: 0 },
  { transform: 'scale(.95)', opacity: 1, offset: .7 },
  { transform: 'scale(1)', opacity: 1 }
], { duration: 220, delay: 140, easing: 'ease-out', fill: 'both' });
await wait(180);  // 帯が入りきった瞬間に、光らせて揺らす
flashLayer.animate([{ opacity: 0 }, { opacity: .6, offset: .15 }, { opacity: 0 }], { duration: 200 });
world.animate([0, -10, 8, -5, 2.5, 0].map(x => ({ transform: \`translateX(\${x}px)\` })), { duration: 360 });`,
      reduced: `@media (prefers-reduced-motion: reduce) {
  /* 帯・立ち絵・言葉は不透明度だけで出す。光らせず、揺らさず、集中線も流さない */
  .is-cutting .band, .is-cutting .cut-chara, .is-cutting .cut-word { animation: cut-fade .2s linear .09s both; }
}
@keyframes cut-fade { from { opacity: 0; } }`
    }
  },

  {
    id: 'link-chart',
    cat: 'game',
    name: '関係図の空欄を埋めて照合する',
    feel: 'つながる・解けた',
    use: '要素どうしの関係を示す図で、空欄を埋めたあとに判定する。正解なら線がつながり、不正解なら弾き出される',
    ms: 260,
    msLabel: '矢印1本が伸びきるまで（照合の溜めは 600ms）',
    easing: 'ease-out',
    desc: 'ノードの枠を矢印でつないだ図。空欄に入る候補を押すと、正解かどうかに関係なく、空欄へ飛んで吸い付く。埋まると照合に入り、空欄が縮みながら光を溜め（溜め）、少し止まる。正解なら、空欄へ向かう矢印が1本ずつ伸びてラベルが弾み、もう一度止まってから画面が光り、枠が順に跳ねる。不正解なら、線はつながらず、空欄が赤く横に震えて、入れた候補が上へ弾き出されて元の位置へ戻る。効果音の目安: 吸い付き約300ms、溜めの開始、結果は止めの120ms後、矢印ごと、完成。 演出中にタップすると最後まで飛ばせる。自分で操作するときは「ループ」をオフにする。',
    setup: (stage, ctx) => gameDemo(stage, ctx, {
      html: `${asset('背景', 'gm-bg')}
        <div class="gm-chart">
          <svg class="gm-lines" viewBox="0 0 240 230" aria-hidden="true">
            <line x1="80" y1="42" x2="160" y2="42" />
            <line class="gm-new" x1="52" y1="76" x2="98" y2="142" pathLength="1" />
            <line class="gm-new" x1="188" y1="76" x2="142" y2="142" pathLength="1" />
          </svg>
          <div class="gm-node" style="left: 16px; top: 10px">${asset('ノード A')}</div>
          <div class="gm-node" style="left: 160px; top: 10px">${asset('ノード B')}</div>
          <div class="gm-node gm-hole" style="left: 88px; top: 140px"></div>
          <span class="gm-tag" style="left: 106px; top: 20px">関係 1</span>
          <span class="gm-tag gm-tag-new" style="left: 34px; top: 100px">関係 2</span>
          <span class="gm-tag gm-tag-new" style="left: 172px; top: 100px">関係 3</span>
        </div>
        <div class="gm-cands">${['ノード C', 'ノード D', 'ノード E'].map(x => `<button type="button" class="gm-cand" data-id="${x}">${asset(x)}</button>`).join('')}</div>
        ${talkBox('空欄に入るものを選んでください。')}`,
      init(k) {
        const hole = k.$('.gm-hole'), tray = k.$('.gm-cands');
        let judging = false;
        // 照合: 溜め → 止め → 正解なら線がつながる / 不正解なら弾き出す
        const judge = async (/** @type {HTMLElement} */ cand) => {
          if (judging) return;
          judging = true;
          await k.wait(HIT_STOP.light);
          await k.done([k.a(hole, k.reduced()
            ? [{ boxShadow: GLOW_OFF }, { boxShadow: GLOW_ON }]
            : [{ transform: 'scale(1)', boxShadow: GLOW_OFF }, { transform: 'scale(.92)', boxShadow: GLOW_ON, offset: .7 }, { transform: 'scale(.92)', boxShadow: GLOW_ON }], 600, { easing: 'ease-in', fill: 'none' })]);
          await k.wait(HIT_STOP.heavy);
          if (cand.dataset.id !== 'ノード D') {
            // 不正解: 空欄が赤く横に震え、候補が上へ弾き出されてから、元の位置へ戻る
            await k.done([
              ...shake(k, hole, 10, 360),
              k.a(hole, [{ boxShadow: RING_RED }, { boxShadow: RING_RED, offset: .5 }, { boxShadow: RING_OFF }], 450, { fill: 'none' }),
              k.a(cand, k.reduced()
                ? [{ opacity: 1 }, { opacity: 0 }]
                : [{ transform: 'translateY(0) scale(1) rotate(0)', easing: 'cubic-bezier(.2, .8, .3, 1)' }, { transform: 'translateY(-36px) scale(1.2) rotate(-14deg)' }], 220, { fill: 'none' }),
            ]);
            await flyInto(k, cand, tray, false);
            judging = false;
            return;
          }
          // 正解: 空欄へ向かう矢印を1本ずつ伸ばし、ラベルを弾ませる
          const tags = k.$$('.gm-tag-new');
          for (const [i, line] of k.$$('.gm-new').entries()) {
            await k.done([
              k.a(line, k.reduced() ? [{ opacity: 0, strokeDashoffset: 0 }, { opacity: 1, strokeDashoffset: 0 }] : [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], 260, { easing: 'ease-out' }),
              k.a(tags[i], k.reduced() ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: 'scale(.4)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], 240, { delay: 160, easing: SNAP }),
            ]);
          }
          // 完成: 止めてから光らせ、枠を順に跳ねさせる
          await k.wait(HIT_STOP.heavy);
          await k.done([
            ...flash(k, .4, 220),
            ...k.$$('.gm-node').map((node, i) => k.a(node, k.reduced()
              ? [{ boxShadow: GLOW_ON }, { boxShadow: GLOW_OFF }]
              : [{ transform: 'translateY(0)' }, { transform: 'translateY(-8px)', offset: .4 }, { transform: 'translateY(0)' }], 320, { delay: i * 70, easing: 'ease-out', fill: 'none' })),
          ]);
        };
        const pick = async (/** @type {HTMLElement} */ cand) => {
          if (judging || hole.firstElementChild) return;
          await flyInto(k, cand, hole);
          await judge(cand);
        };
        const cands = k.$$('.gm-cand');
        cands.forEach(c => {
          onTap(k, c, () => pick(c));
        });
        return { pick, cands };
      },
      autoplay: async (k, { pick, cands }) => {
        // 1回目: 外れを入れて弾き出される → 2回目: 正しい候補で線がつながる
        for (const i of [0, 1]) {
          await k.wait(500);
          press(k, cands[i]);
          await pick(cands[i]);
        }
      },
    }),
    code: {
      css: `/* 照合の溜め: 空欄が縮みながら光を溜める */
.hole.is-checking { animation: charge .6s ease-in; }
@keyframes charge {
  from { transform: scale(1); box-shadow: none; }
  70%, to { transform: scale(.92); box-shadow: 0 0 0 3px rgba(110, 168, 255, .9); }
}
/* 不正解: 空欄が赤く横に震え、候補が上へ弾き出される */
.hole.is-ng { animation: no .36s linear, ring .45s; }
@keyframes no { 20% { transform: translateX(-10px); } 40% { transform: translateX(8px); } 60% { transform: translateX(-5px); } 80% { transform: translateX(2px); } }
@keyframes ring { 0%, 50% { box-shadow: 0 0 0 2px #ff5a5f; } }
.cand.is-ejected { animation: eject .22s cubic-bezier(.2, .8, .3, 1); }
@keyframes eject { to { transform: translateY(-36px) scale(1.2) rotate(-14deg); } }
/* 正解: 矢印は SVG の line に pathLength="1" を付け、線の長さを 1 として描き足す */
.new-line { stroke-dasharray: 1; stroke-dashoffset: 1; }
.is-linked .new-line { animation: draw .26s ease-out forwards; }
.is-linked .new-line:nth-of-type(2) { animation-delay: .26s; }
@keyframes draw { to { stroke-dashoffset: 0; } }
/* ラベルは線が伸びる途中で弾む */
.is-linked .tag-new { animation: tag-pop .24s cubic-bezier(.3, 1.45, .6, 1) .16s both; }
@keyframes tag-pop { from { transform: scale(.4); opacity: 0; } }
/* 完成: 枠が順に跳ねる（--i は 0, 1, 2…） */
.is-complete .node { animation: hop .32s ease-out calc(var(--i) * 70ms); }
@keyframes hop { 40% { transform: translateY(-8px); } }`,
      waapi: `// 埋まったら照合: 溜め → 止め → 結果
await hole.animate([
  { transform: 'scale(1)', boxShadow: 'none' },
  { transform: 'scale(.92)', boxShadow: '0 0 0 3px rgba(110, 168, 255, .9)', offset: .7 },
  { transform: 'scale(.92)', boxShadow: '0 0 0 3px rgba(110, 168, 255, .9)' }
], { duration: 600, easing: 'ease-in' }).finished;
await wait(120);   // ヒットストップ
if (!correct) {
  // 不正解: 空欄を横に揺らし、候補を上へ弾き出す
  hole.animate([0, -10, 8, -5, 2, 0].map(x => ({ transform: \`translateX(\${x}px)\` })), { duration: 360 });
  await cand.animate([
    { transform: 'none', easing: 'cubic-bezier(.2, .8, .3, 1)' },
    { transform: 'translateY(-36px) scale(1.2) rotate(-14deg)' }
  ], { duration: 220 }).finished;
  return;   // このあと候補を元の位置へ戻す
}
// 正解: 矢印を1本ずつ伸ばす
for (const [i, line] of newLines.entries()) {
  await Promise.all([
    line.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }],
      { duration: 260, easing: 'ease-out', fill: 'forwards' }).finished,
    tags[i].animate([{ transform: 'scale(.4)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }],
      { duration: 240, delay: 160, easing: 'cubic-bezier(.3, 1.45, .6, 1)', fill: 'both' }).finished,
  ]);
}
await wait(120);   // ヒットストップ
nodes.forEach((node, i) => node.animate([
  { transform: 'translateY(0)' }, { transform: 'translateY(-8px)', offset: .4 }, { transform: 'translateY(0)' }
], { duration: 320, delay: i * 70, easing: 'ease-out' }));`,
      reduced: `@media (prefers-reduced-motion: reduce) {
  /* 線は描き足さず、不透明度で出す。溜めは青い縁、不正解は赤い縁、完成は枠の光で示す */
  .hole.is-checking { animation: hole-glow .6s ease-in both; }
  .hole.is-ng { animation: ng-ring .45s; }
  .cand.is-ejected { animation: cand-out .22s forwards; }
  .new-line { stroke-dashoffset: 0; opacity: 0; }
  .is-linked .new-line { animation: line-fade .26s forwards; }
  .is-linked .tag-new { animation: line-fade .24s .16s both; }
  .is-complete .node { animation: node-glow .32s; }
}
@keyframes hole-glow { from { box-shadow: none; } to { box-shadow: 0 0 0 3px rgba(110, 168, 255, .9); } }
@keyframes ng-ring { 0%, 50% { box-shadow: 0 0 0 2px #ff5a5f; } }
@keyframes cand-out { to { opacity: 0; } }
@keyframes line-fade { to { opacity: 1; } }
@keyframes node-glow { from { box-shadow: 0 0 0 3px rgba(110, 168, 255, .9); } }`
    }
  },

  {
    id: 'line-step',
    cat: 'game',
    name: 'テキスト送り（開始と前後）',
    feel: '区切り・テンポよく',
    use: '複数のテキストを1つずつ送りながら見ていく場面の、始まりと前後の送り',
    ms: 180,
    msLabel: '次のテキストが入るまで',
    easing: 'cubic-bezier(.2, .8, .2, 1)',
    desc: '始めに、上下の帯が左右から入り、文字が広がりながら現れる「START」の表示が出る。「次 ▶」「◀ 前」を押すと、今のテキストが送る方向へ抜け、次のテキストが反対側から入る。位置を示す点は、今の点だけ横に伸びる。最後のテキストで「次」を押すと、文がゴムのように少し引っ張られて戻り、それ以上は進まないことを示す。効果音の目安: 開始の帯、送りごと、端に当たったとき。 演出中にタップすると最後まで飛ばせる。自分で操作するときは「ループ」をオフにする。',
    setup: (stage, ctx) => gameDemo(stage, ctx, {
      html: `${WORLD}
        <div class="gm-banner" aria-hidden="true"><i></i><b>START</b><i></i></div>
        <div class="gm-box"><span class="gm-name">キャラ名</span><p class="gm-line"></p>
          <div class="gm-steps"><button type="button" class="gm-prev" aria-label="前のテキスト">◀</button><span class="gm-dots">${'<i></i>'.repeat(4)}</span><button type="button" class="gm-next" aria-label="次のテキスト">▶</button></div>
        </div>`,
      init(k) {
        const LINES = ['1つ目のテキストです。', '2つ目のテキストです。', '3つ目のテキストです。', '4つ目のテキストです。'];
        let at = 0;
        const line = k.$('.gm-line'), dots = k.$$('.gm-dots i');
        const markDot = (/** @type {number} */ from, /** @type {number} */ to) => [
          k.a(dots[from], [{ width: '16px', backgroundColor: ACCENT }, { width: '6px', backgroundColor: 'rgba(255,255,255,.3)' }], 200, { easing: 'ease-out' }),
          k.a(dots[to], [{ width: '6px', backgroundColor: 'rgba(255,255,255,.3)' }, { width: '16px', backgroundColor: ACCENT }], 200, { easing: 'ease-out' }),
        ];
        const start = async () => {
          const [top, bottom] = k.$$('.gm-banner i'), label = k.$('.gm-banner b'), banner = k.$('.gm-banner');
          const r = k.reduced();
          banner.style.opacity = '1';
          await k.done([
            k.a(top, r ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: 'translateX(-100%)' }, { transform: 'translateX(0)' }], 220, { easing: 'cubic-bezier(.2, .9, .3, 1)' }),
            k.a(bottom, r ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: 'translateX(100%)' }, { transform: 'translateX(0)' }], 220, { easing: 'cubic-bezier(.2, .9, .3, 1)' }),
            k.a(label, [{ letterSpacing: '.8em', opacity: 0 }, { letterSpacing: '.25em', opacity: 1 }], 280, { delay: 120, easing: 'ease-out' }),
          ]);
          await k.wait(600);
          await k.done([k.a(banner, [{ opacity: 1 }, { opacity: 0 }], 200, { easing: 'ease-in' })]);
          at = 0;
          line.textContent = LINES[0];
          await k.done([k.a(line, [{ opacity: 0 }, { opacity: 1 }], 180, { fill: 'none' }), ...markDot(3, 0)]);
        };
        const step = async (/** @type {1 | -1} */ dir) => {
          const next = at + dir;
          const r = k.reduced();
          if (next < 0 || next >= LINES.length) {
            // 端: ゴムのように引っ張られて戻る
            const btn = k.$(dir > 0 ? '.gm-next' : '.gm-prev');
            await k.done(r
              ? [k.a(btn, [{ color: RED }, { color: TEXT }], 400, { fill: 'none' })]
              : [k.a(line, [{ transform: 'translateX(0)' }, { transform: `translateX(${-10 * dir}px)`, offset: .3 }, { transform: 'translateX(0)' }], 320, { easing: 'cubic-bezier(.3, 1.5, .6, 1)', fill: 'none' }), ...shake(k, btn, 3, 220)]);
            return;
          }
          // 今のテキストを送る方向へ抜き、次のテキストを反対側から入れる
          await k.done([k.a(line, r ? [{ opacity: 1 }, { opacity: 0 }] : [{ transform: 'translateX(0)', opacity: 1 }, { transform: `translateX(${-24 * dir}px)`, opacity: 0 }], 120, { easing: 'ease-in', fill: 'forwards' })]);
          line.textContent = LINES[next];
          await k.done([
            k.a(line, r ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: `translateX(${24 * dir}px)`, opacity: 0 }, { transform: 'translateX(0)', opacity: 1 }], 180, { easing: 'cubic-bezier(.2, .8, .2, 1)' }),
            ...markDot(at, next),
          ]);
          at = next;
        };
        const prev = k.$('.gm-prev'), next = k.$('.gm-next');
        for (const [btn, dir] of /** @type {[HTMLElement, 1 | -1][]} */ ([[prev, -1], [next, 1]])) {
          onTap(k, btn, () => step(dir));
        }
        line.textContent = LINES[0];
        return { start, step, prev, next };
      },
      autoplay: async (k, { start, step, prev, next }) => {
        await start();
        for (const dir of /** @type {(1 | -1)[]} */ ([1, 1, 1, 1, -1])) {
          await k.wait(500);
          press(k, dir > 0 ? next : prev);
          await step(dir);
        }
      },
    }),
    code: {
      css: `/* 開始の帯: 上下の帯が左右から入り、文字が広がりながら現れる */
.banner .top    { animation: from-left .22s cubic-bezier(.2, .9, .3, 1) both; }
.banner .bottom { animation: from-right .22s cubic-bezier(.2, .9, .3, 1) both; }
.banner b { animation: spread .28s ease-out .12s both; }
@keyframes from-left  { from { transform: translateX(-100%); } }
@keyframes from-right { from { transform: translateX(100%); } }
@keyframes spread { from { letter-spacing: .8em; opacity: 0; } to { letter-spacing: .25em; } }
/* 送り: 抜ける（120ms）→ 反対側から入る（180ms）。--dir は 1（次）か -1（前） */
.line.is-leaving  { animation: leave .12s ease-in forwards; }
.line.is-entering { animation: enter .18s cubic-bezier(.2, .8, .2, 1); }
@keyframes leave { to { transform: translateX(calc(var(--dir) * -24px)); opacity: 0; } }
@keyframes enter { from { transform: translateX(calc(var(--dir) * 24px)); opacity: 0; } }
/* 端: ゴムのように引っ張られて戻る */
.line.is-edge { animation: edge .32s cubic-bezier(.3, 1.5, .6, 1); }
@keyframes edge { 30% { transform: translateX(calc(var(--dir) * -10px)); } }
/* 今の点だけ横に伸ばす */
.dots i { width: 6px; transition: width .2s ease-out, background-color .2s; }
.dots i.is-now { width: 16px; background: #6ea8ff; }`,
      waapi: `async function step(dir) {
  if (at + dir < 0 || at + dir >= lines.length) {
    // 端: 少し引っ張られて戻る
    line.animate([
      { transform: 'translateX(0)' },
      { transform: \`translateX(\${-10 * dir}px)\`, offset: .3 },
      { transform: 'translateX(0)' }
    ], { duration: 320, easing: 'cubic-bezier(.3, 1.5, .6, 1)' });
    return;
  }
  await line.animate([{ transform: 'translateX(0)', opacity: 1 },
    { transform: \`translateX(\${-24 * dir}px)\`, opacity: 0 }], { duration: 120, easing: 'ease-in' }).finished;
  at += dir;
  line.textContent = lines[at];
  line.animate([{ transform: \`translateX(\${24 * dir}px)\`, opacity: 0 },
    { transform: 'translateX(0)', opacity: 1 }], { duration: 180, easing: 'cubic-bezier(.2, .8, .2, 1)' });
}`,
      reduced: `@media (prefers-reduced-motion: reduce) {
  /* 横に動かさず、不透明度で入れ替える。端に当たったら矢印の色で示す */
  .banner .top, .banner .bottom { animation: fade .22s both; }
  .line.is-leaving  { animation: fade-out .12s forwards; }
  .line.is-entering { animation: fade .18s; }
  .line.is-edge { animation: none; }
  .next.is-edge, .prev.is-edge { animation: edge-color .4s; }
}
@keyframes fade { from { opacity: 0; } }
@keyframes fade-out { to { opacity: 0; } }
@keyframes edge-color { from { color: #ff5a5f; } }`
    }
  },

  {
    id: 'item-get',
    cat: 'game',
    name: '入手と登録（中央で見せてから収納）',
    feel: '収集・ご褒美',
    use: 'アイテムを拾う、キーワードを図鑑に登録する。一度大きく見せてから、持ち物へしまう',
    ms: 420,
    msLabel: '中央からアイコンへ収まるまで（中央で見せるのは 450ms）',
    easing: 'cubic-bezier(.4, 0, .6, 1)',
    desc: 'リストの中の光っている行を押すと、行が光り、その位置にアイテムが弾んで現れ、画面の中央へ大きく飛び出す（背景は暗くなる）。少し止めて見せたあと、弧を描いて右上のアイテムのアイコンへ小さく吸い込まれる。アイコンは潰れて伸びて戻り（着地の手応え）、件数が弾んで増え、下に知らせが出る。下線のキーワードを押すと、同じ動きで図鑑のアイコンへ入る。効果音の目安: 押下0ms、中央に出る約360ms、収納の開始約900ms、着地約1300ms。 演出中にタップすると最後まで飛ばせる。自分で操作するときは「ループ」をオフにする。',
    setup: (stage, ctx) => gameDemo(stage, ctx, {
      html: `<div class="gm-doc">
          <small>リスト</small>
          <p>テキストの行</p>
          <p><button type="button" class="gm-hit">アイテムが拾える行</button></p>
          <p>テキストの行</p>
          <p><button type="button" class="gm-term">キーワード</button>がある行</p>
        </div>
        <div class="gm-icons">
          <span class="gm-icon" data-kind="item">アイテム<b>2</b></span>
          <span class="gm-icon" data-kind="term">図鑑<b>5</b></span>
        </div>
        <div class="gm-getdim" aria-hidden="true"></div>
        <div class="gm-get-toast" role="status"></div>
        ${talkBox('光っている行と、下線のキーワードを押してください。')}`,
      init(k) {
        const toast = k.$('.gm-get-toast'), dim = k.$('.gm-getdim');
        const obtain = async (/** @type {HTMLElement} */ src, /** @type {'item' | 'term'} */ kind) => {
          if (src.classList.contains('is-got')) return;
          src.classList.add('is-got');
          const icon = k.$(`.gm-icon[data-kind="${kind}"]`), badge = /** @type {HTMLElement} */ (icon.querySelector('b'));
          const r = k.reduced();
          // アイテムを、押した位置に出す（外側で横、内側で縦に動かして弧にする）
          const outer = document.createElement('div');
          outer.className = 'gm-token';
          outer.innerHTML = `<div>${kind === 'item' ? asset('アイテム') : `<span class="gm-token-word">${src.textContent}</span>`}</div>`;
          k.root.append(outer);
          const inner = /** @type {HTMLElement} */ (outer.firstElementChild);
          const s = k.pos(src), t = k.pos(outer), d = k.pos(icon);
          outer.style.left = `${s.cx - t.w / 2}px`;
          outer.style.top = `${s.cy - t.h / 2}px`;
          const dx = d.cx - s.cx, dy = d.cy - s.cy;
          // 中央（会話枠より上）の位置
          const cx = k.root.clientWidth / 2, cy = k.root.clientHeight * .36;
          const x1 = cx - s.cx, y1 = cy - s.cy;
          // 1 押した位置に出る
          await k.done([
            k.a(src, [{ backgroundColor: 'rgba(255, 210, 63, .5)' }, { backgroundColor: 'rgba(255, 210, 63, 0)' }], 500, { fill: 'none' }),
            k.a(inner, r ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: 'scale(.5)', opacity: 0 }, { transform: 'scale(1.2)', opacity: 1, offset: .6 }, { transform: 'scale(1)', opacity: 1 }], 220, { easing: 'ease-out' }),
          ]);
          await k.wait(HIT_STOP.light);
          // 2 画面の中央へ大きく飛び出す（背景は暗くなる）。少し行き過ぎて収まる
          if (r) {
            outer.style.left = `${cx - t.w / 2}px`;
            outer.style.top = `${cy - t.h / 2}px`;
            outer.classList.add('is-big');
          }
          await k.done([
            k.a(dim, [{ opacity: 0 }, { opacity: .6 }], 260, { easing: 'ease-out', fill: 'forwards' }),
            ...(r ? [k.a(inner, [{ opacity: 0 }, { opacity: 1 }], 220, { easing: 'linear' })] : [
              k.a(outer, [{ transform: 'translateX(0)' }, { transform: `translateX(${x1}px)` }], 360, { easing: 'cubic-bezier(.2, .8, .2, 1)' }),
              k.a(inner, [
                { transform: 'translateY(0) scale(1)', easing: 'cubic-bezier(.2, .8, .2, 1)' },
                { transform: `translateY(${y1}px) scale(${BIG * 1.12})`, offset: .75 },
                { transform: `translateY(${y1}px) scale(${BIG})` },
              ], 360),
            ]),
          ]);
          await k.wait(450);
          // 3 弧を描いて、アイコンへ小さく吸い込まれる
          await k.done(r
            ? [k.a(inner, [{ opacity: 1 }, { opacity: 0 }], 200, { easing: 'linear' }), k.a(dim, [{ opacity: .6 }, { opacity: 0 }], 260, { fill: 'forwards' })]
            : [
              k.a(dim, [{ opacity: .6 }, { opacity: 0 }], 420, { fill: 'forwards' }),
              k.a(outer, [{ transform: `translateX(${x1}px)` }, { transform: `translateX(${dx}px)` }], 420, { easing: 'cubic-bezier(.4, 0, .6, 1)' }),
              k.a(inner, [
                { transform: `translateY(${y1}px) scale(${BIG})`, easing: 'ease-out' },
                { transform: `translateY(${Math.min(y1, dy) - 30}px) scale(${BIG * .7})`, offset: .35, easing: 'ease-in' },
                { transform: `translateY(${dy}px) scale(.3)`, opacity: .6 },
              ], 420),
            ]);
          outer.remove();
          badge.textContent = String(Number(badge.textContent) + 1);
          toast.textContent = kind === 'item' ? 'アイテムを手に入れた' : '図鑑に登録した';
          // 着地の手応え: アイコンが潰れて伸びて戻り、件数が弾む。知らせを出す
          await k.done([
            k.a(icon, r ? [{ filter: 'brightness(1.8)' }, { filter: 'brightness(1)' }] : [{ transform: 'scale(1)' }, { transform: 'scale(1.3, .75)', offset: .25 }, { transform: 'scale(.9, 1.12)', offset: .55 }, { transform: 'scale(1)' }], 320, { easing: 'ease-out', fill: 'none' }),
            k.a(badge, r ? [{ opacity: .3 }, { opacity: 1 }] : [{ transform: 'scale(.3)' }, { transform: 'scale(1.3)', offset: .6 }, { transform: 'scale(1)' }], 300, { delay: 60, easing: 'ease-out', fill: 'none' }),
            k.a(toast, r ? [{ opacity: 0 }, { opacity: 1, offset: .15 }, { opacity: 1, offset: .85 }, { opacity: 0 }] : [
              { transform: 'translateY(-8px)', opacity: 0 }, { transform: 'translateY(0)', opacity: 1, offset: .15 },
              { transform: 'translateY(0)', opacity: 1, offset: .85 }, { transform: 'translateY(-8px)', opacity: 0 },
            ], 1300, { delay: 80, fill: 'none' }),
          ]);
        };
        const hit = k.$('.gm-hit'), term = k.$('.gm-term');
        for (const [el, kind] of /** @type {[HTMLElement, 'item' | 'term'][]} */ ([[hit, 'item'], [term, 'term']])) {
          onTap(k, el, () => obtain(el, kind));
        }
        return { obtain, hit, term };
      },
      autoplay: async (k, { obtain, hit, term }) => {
        await k.wait(400);
        press(k, hit);
        await obtain(hit, 'item');
        await k.wait(300);
        press(k, term);
        await obtain(term, 'term');
      },
    }),
    code: {
      css: `/* 1. 中央へ大きく飛び出す: 外側（横）と内側（縦＋拡大）に分ける。--x1, --y1 は中央までの距離 */
.token.is-show { animation: show-x .36s cubic-bezier(.2, .8, .2, 1) forwards; }
.token.is-show > * { animation: show-y .36s forwards; }
@keyframes show-x { to { transform: translateX(var(--x1)); } }
@keyframes show-y {
  from { animation-timing-function: cubic-bezier(.2, .8, .2, 1); }
  75%  { transform: translateY(var(--y1)) scale(2.69); }
  to   { transform: translateY(var(--y1)) scale(2.4); }
}
.dim.is-on { animation: dim-in .26s ease-out forwards; }
@keyframes dim-in { to { opacity: .6; } }
/* 2. 少し止めてから、弧を描いて収納: 外側（横）と内側（縦）に別のイージングをかける。--dx, --dy はアイコンまでの距離 */
.token.is-store { animation: fly-x .42s cubic-bezier(.4, 0, .6, 1) forwards; }
.token.is-store > * { animation: fly-y .42s forwards; }
@keyframes fly-x { from { transform: translateX(var(--x1)); } to { transform: translateX(var(--dx)); } }
@keyframes fly-y {
  from { transform: translateY(var(--y1)) scale(2.4); animation-timing-function: ease-out; }
  35%  { transform: translateY(calc(min(var(--y1), var(--dy)) - 30px)) scale(1.7); animation-timing-function: ease-in; }
  to   { transform: translateY(var(--dy)) scale(.3); opacity: .6; }
}
/* 着地: 潰れて伸びて戻る。件数は弾む */
.icon.is-landed { animation: squash .32s ease-out; }
@keyframes squash {
  25% { transform: scale(1.3, .75); }
  55% { transform: scale(.9, 1.12); }
}
.icon.is-landed b { animation: count-pop .3s ease-out .06s; }
@keyframes count-pop { from { transform: scale(.3); } 60% { transform: scale(1.3); } }`,
      waapi: `// 中央へ: 外側で横、内側で縦と拡大。少し行き過ぎて収まる
dim.animate([{ opacity: 0 }, { opacity: .6 }], { duration: 260, fill: 'forwards' });
await Promise.all([
  outer.animate([{ transform: 'translateX(0)' }, { transform: \`translateX(\${x1}px)\` }],
    { duration: 360, easing: 'cubic-bezier(.2, .8, .2, 1)', fill: 'forwards' }).finished,
  inner.animate([
    { transform: 'translateY(0) scale(1)', easing: 'cubic-bezier(.2, .8, .2, 1)' },
    { transform: \`translateY(\${y1}px) scale(2.69)\`, offset: .75 },
    { transform: \`translateY(\${y1}px) scale(2.4)\` }
  ], { duration: 360, fill: 'forwards' }).finished,
]);
await wait(450);   // 見せる時間
// 収納: 外側で横、内側で縦に動かすと、イージングの違いで弧になる
dim.animate([{ opacity: .6 }, { opacity: 0 }], { duration: 420, fill: 'forwards' });
await Promise.all([
  outer.animate([{ transform: \`translateX(\${x1}px)\` }, { transform: \`translateX(\${dx}px)\` }],
    { duration: 420, easing: 'cubic-bezier(.4, 0, .6, 1)', fill: 'forwards' }).finished,
  inner.animate([
    { transform: \`translateY(\${y1}px) scale(2.4)\`, easing: 'ease-out' },
    { transform: \`translateY(\${Math.min(y1, dy) - 30}px) scale(1.7)\`, offset: .35, easing: 'ease-in' },
    { transform: \`translateY(\${dy}px) scale(.3)\`, opacity: .6 }
  ], { duration: 420, fill: 'forwards' }).finished,
]);
token.remove();
icon.animate([
  { transform: 'scale(1)' }, { transform: 'scale(1.3, .75)', offset: .25 },
  { transform: 'scale(.9, 1.12)', offset: .55 }, { transform: 'scale(1)' }
], { duration: 320, easing: 'ease-out' });`,
      reduced: `@media (prefers-reduced-motion: reduce) {
  /* 飛ばさず、中央に大きく（サイズで）出して、その場で消す。アイコンは明るさ、件数は不透明度で知らせる */
  .token.is-show, .token.is-show > * { animation: token-in .22s linear both; }
  .token.is-store, .token.is-store > * { animation: token-out .2s linear forwards; }
  .icon.is-landed { animation: icon-glow .32s; }
  .icon.is-landed b { animation: count-fade .3s; }
}
@keyframes token-in { from { opacity: 0; } }
@keyframes token-out { to { opacity: 0; } }
@keyframes icon-glow { from { filter: brightness(1.8); } }
@keyframes count-fade { from { opacity: .3; } }`
    }
  },

  {
    id: 'choice-pick',
    cat: 'game',
    name: '選択肢（触れる・決める）',
    feel: '迷い・決断',
    use: '会話の分岐、行動の選択。一度で結果が決まる場面では緊張を足す',
    ms: 260,
    msLabel: '1つの選択肢が入るまで',
    easing: 'cubic-bezier(.2, .8, .2, 1)',
    desc: '選択肢が右から順に入る。カーソルを乗せると左へ少し出て明るくなり、押した瞬間に沈む。決めると少し止まって光り、ほかの選択肢は右へ抜ける。「危険な場面」をオンにすると、画面のふちが赤く暗くなり、選択肢はゆっくり入って赤い縁が脈打ち、決めたときの止めが長くなる。効果音の目安: 入る行ごと、決定0ms。 演出中にタップすると最後まで飛ばせる。自分で操作するときは「ループ」をオフにする。',
    setup: (stage, ctx) => gameDemo(stage, ctx, {
      html: `${WORLD}
        <div class="gm-vignette is-red" aria-hidden="true"></div>
        <label class="gm-toggle"><input type="checkbox"> 危険な場面</label>
        <div class="gm-choices">${['選択肢 1', '選択肢 2', '選択肢 3'].map(x => `<button type="button" class="gm-choice">${x}</button>`).join('')}</div>
        ${talkBox('テキストが入ります。')}
        <button type="button" class="gm-again" hidden>もう一度</button>`,
      init(k) {
        const toggle = /** @type {HTMLInputElement} */ (k.$('.gm-toggle input'));
        const choices = k.$$('.gm-choice'), again = k.$('.gm-again'), vignette = k.$('.gm-vignette');
        let open = false;
        const show = async (danger = toggle.checked) => {
          open = true;
          toggle.checked = danger;
          k.root.classList.toggle('is-danger', danger);
          again.hidden = true;
          const r = k.reduced();
          const [ms, gap] = danger ? [360, 120] : [260, 70];
          await k.done([
            k.a(vignette, [{ opacity: 0 }, { opacity: danger ? 1 : 0 }], 300, { easing: 'ease-out' }),
            ...choices.flatMap((c, i) => [
              k.a(c, r ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: 'translateX(48px)', opacity: 0 }, { transform: 'translateX(0)', opacity: 1 }], ms, { delay: i * gap, easing: 'cubic-bezier(.2, .8, .2, 1)' }),
              ...(danger ? [k.a(c, [{ boxShadow: RING_OFF }, { boxShadow: RING_RED }, { boxShadow: RING_OFF }], 800, { delay: 300, iterations: 2, fill: 'none' })] : []),
            ]),
          ]);
        };
        const pick = async (/** @type {HTMLElement} */ chosen) => {
          if (!open) return;
          open = false;
          const danger = toggle.checked, r = k.reduced();
          chosen.classList.add('is-chosen');
          // 決めた瞬間に止めて光らせる（危険な場面は長く止める）
          await k.done([k.a(chosen, r
            ? [{ backgroundColor: '#fff', color: '#0b1220' }, { backgroundColor: ACCENT, color: '#0b1220' }]
            : [{ transform: 'scale(1.05)', backgroundColor: '#fff', color: '#0b1220' }, { transform: 'scale(1)', backgroundColor: ACCENT, color: '#0b1220' }], 160, { easing: 'ease-out' })]);
          await k.wait(danger ? HIT_STOP.heavy * 2 : HIT_STOP.light);
          if (danger) await k.done(shake(k, k.$('.gm-world'), 6, 300));
          await k.done([
            ...choices.filter(c => c !== chosen).map((c, i) => k.a(c, r ? [{ opacity: 1 }, { opacity: 0 }] : [{ transform: 'translateX(0)', opacity: 1 }, { transform: 'translateX(60px)', opacity: 0 }], 200, { delay: i * 40, easing: 'ease-in' })),
            k.a(chosen, [{ opacity: 1 }, { opacity: 0 }], 200, { delay: 350, easing: 'ease-in' }),
            k.a(vignette, [{ opacity: danger ? 1 : 0 }, { opacity: 0 }], 300, { delay: 300 }),
          ]);
          chosen.classList.remove('is-chosen');
          k.root.classList.remove('is-danger');
          again.hidden = false;
        };
        choices.forEach(c => {
          onTap(k, c, () => pick(c));
        });
        again.addEventListener('click', () => { cancelAll(k.root); k.play(() => show()); });
        return { show, pick, choices };
      },
      autoplay: async (k, { show, pick, choices }) => {
        for (const [danger, i] of /** @type {[boolean, number][]} */ ([[false, 1], [true, 0]])) {
          cancelAll(k.root);
          await show(danger);
          await k.wait(600);
          press(k, choices[i]);
          await pick(choices[i]);
          await k.wait(400);
        }
      },
    }),
    code: {
      css: `/* 入る: 右から順に（--i は 0, 1, 2）。危険な場面はゆっくり、間隔も広く */
.choice { animation: choice-in .26s cubic-bezier(.2, .8, .2, 1) calc(var(--i) * 70ms) backwards; }
.is-danger .choice { animation-duration: .36s; animation-delay: calc(var(--i) * 120ms); }
@keyframes choice-in { from { transform: translateX(48px); opacity: 0; } }
/* 触れる: 左へ少し出て明るくなる。押した瞬間に沈む */
.choice { transition: transform .12s ease-out, background-color .12s; }
.choice:hover  { transform: translateX(-4px); background: rgba(40, 52, 80, .95); }
.choice:active { transform: scale(.92); transition-duration: 0s; }
/* 危険な場面: 赤い縁が脈打つ */
.is-danger .choice { box-shadow: 0 0 0 2px rgba(255, 90, 95, .6); }
/* 決める: 白く光ってから色が付き、ほかは右へ抜ける */
.choice.is-chosen { animation: chosen .16s ease-out forwards; }
@keyframes chosen {
  from { transform: scale(1.05); background: #fff; color: #0b1220; }
  to   { background: #6ea8ff; color: #0b1220; }
}
.is-decided .choice:not(.is-chosen) { animation: choice-out .2s ease-in forwards; }
@keyframes choice-out { to { transform: translateX(60px); opacity: 0; } }`,
      waapi: `async function pick(chosen) {
  await chosen.animate([
    { transform: 'scale(1.05)', backgroundColor: '#fff', color: '#0b1220' },
    { transform: 'scale(1)', backgroundColor: '#6ea8ff', color: '#0b1220' }
  ], { duration: 160, easing: 'ease-out', fill: 'forwards' }).finished;
  await wait(danger ? 240 : 60);   // ヒットストップ（危険な場面は長く）
  others.forEach((c, i) => c.animate(
    [{ transform: 'translateX(0)', opacity: 1 }, { transform: 'translateX(60px)', opacity: 0 }],
    { duration: 200, delay: i * 40, easing: 'ease-in', fill: 'forwards' }
  ));
}`,
      reduced: `@media (prefers-reduced-motion: reduce) {
  /* 動かさず、不透明度と色だけで出入りと決定を示す */
  .choice, .is-danger .choice { animation-name: choice-fade; }
  .choice:hover, .choice:active { transform: none; }
  .choice.is-chosen { animation: chosen-color .16s forwards; }
  .is-decided .choice:not(.is-chosen) { animation: choice-gone .2s forwards; }
}
@keyframes choice-fade { from { opacity: 0; } }
@keyframes chosen-color { from { background: #fff; } to { background: #6ea8ff; color: #0b1220; } }
@keyframes choice-gone { to { opacity: 0; } }`
    }
  },

  {
    id: 'game-over',
    cat: 'game',
    name: 'ゲームオーバーとやり直し',
    feel: '重い・でも待たせない',
    use: '失敗が決まった瞬間と、すぐにやり直せる導線',
    ms: 800,
    msLabel: '画面から色が抜けるまで',
    easing: 'ease-out',
    desc: 'ゲージが100%に達すると、画面が一瞬光って止まり、色が抜けながらゆっくり寄っていく。暗くなったところに「GAME OVER」の文字が詰まりながら現れ、すぐ下に「やり直す」が出る。押すと0.3秒で色と明るさが戻る（待たせない）。上のボタンで何度でも試せる。効果音の目安: 100%に達した瞬間、文字が出る約900ms。 演出中にタップすると最後まで飛ばせる。自分で操作するときは「ループ」をオフにする。',
    setup: (stage, ctx) => gameDemo(stage, ctx, {
      html: `<div class="gm-fall">${WORLD}
          <div class="gm-rate gm-rate-mini"><span class="gm-rate-label">ゲージ</span><b class="gm-rate-num">90%</b><div class="gm-rate-bar"><div class="gm-rate-fill" style="width: 90%"></div></div></div>
          ${talkBox('テキストが入ります。')}
        </div>
        <div class="gm-black" aria-hidden="true"></div>
        <div class="gm-over"><b>GAME OVER</b><small>直前の場面から、やり直せます</small><button type="button" class="gm-retry">やり直す</button></div>
        <div class="gm-ctl gm-ctl-top"><button type="button" class="gm-lose">100%にする</button></div>`,
      init(k) {
        let lost = false;
        const fall = k.$('.gm-fall'), black = k.$('.gm-black'), over = k.$('.gm-over'), fill = k.$('.gm-rate-fill'), num = k.$('.gm-rate-num');
        const parts = () => [k.$('.gm-over b'), k.$('.gm-over small'), k.$('.gm-retry')];
        const lose = async () => {
          if (lost) return;
          lost = true;
          const r = k.reduced();
          fill.style.width = '100%';
          num.textContent = '100%';
          await k.done([k.a(fill, [{ width: '90%' }, { width: '100%' }], 160, { easing: 'ease-out', fill: 'none' })]);
          // 達した瞬間: 光って止まる
          await k.done(flash(k, .5, 120));
          await k.wait(HIT_STOP.heavy * 2);
          // 色が抜けながら寄っていき、暗くなる（文字・ボタンと一緒に、すべて終わるまで待つ）
          const fade = [
            k.a(fall, [{ filter: 'grayscale(0) brightness(1)' }, { filter: 'grayscale(1) brightness(.6)' }], 800, { easing: 'ease-out' }),
            ...(r ? [] : [k.a(fall, [{ transform: 'scale(1)' }, { transform: 'scale(1.06)' }], 1600, { easing: 'cubic-bezier(.2, 0, .2, 1)' })]),
            k.a(black, [{ opacity: 0 }, { opacity: .8 }], 600, { delay: 400, easing: 'ease-in' }),
          ];
          over.hidden = false;
          const [title, sub, retry] = parts();
          await k.done([
            ...fade,
            k.a(title, [{ letterSpacing: '1em', opacity: 0 }, { letterSpacing: '.3em', opacity: 1 }], 500, { delay: 900, easing: 'ease-out' }),
            ...[sub, retry].map((el, i) => k.a(el, r ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: 'translateY(8px)', opacity: 0 }, { transform: 'translateY(0)', opacity: 1 }], 250, { delay: 1250 + i * 80, easing: 'ease-out' })),
          ]);
        };
        const retry = async () => {
          if (!lost) return;
          // 待たせない: 0.3秒で戻す
          await k.done([
            k.a(fall, [{ filter: 'grayscale(1) brightness(.6)' }, { filter: 'grayscale(0) brightness(1)' }], 300, { easing: 'ease-out' }),
            ...(k.reduced() ? [] : [k.a(fall, [{ transform: 'scale(1.06)' }, { transform: 'scale(1)' }], 300, { easing: 'ease-out' })]),
            k.a(black, [{ opacity: .8 }, { opacity: 0 }], 300),
            ...parts().map(el => k.a(el, [{ opacity: 1 }, { opacity: 0 }], 150)),
          ]);
          cancelAll(k.root);
          over.hidden = true;
          fill.style.width = '90%';
          num.textContent = '90%';
          lost = false;
        };
        const lb = k.$('.gm-lose'), rb = k.$('.gm-retry');
        onTap(k, lb, lose);
        onTap(k, rb, retry);
        over.hidden = true;
        return { lose };
      },
      autoplay: async (k, { lose }) => {
        await k.wait(400);
        await lose();
      },
    }),
    code: {
      css: `/* 負け: 光って止まり（〜.4s）、色が抜けながら寄り、暗くなって文字が出る */
.is-lost .fall {
  animation: drain .8s ease-out .4s both, push-in 1.6s cubic-bezier(.2, 0, .2, 1) .4s both;
}
@keyframes drain   { to { filter: grayscale(1) brightness(.6); } }
@keyframes push-in { to { transform: scale(1.06); } }
.is-lost .black { animation: black .6s ease-in .8s both; }
@keyframes black { from { opacity: 0; } to { opacity: .8; } }
.is-lost .over b { animation: title .5s ease-out 1.3s both; }
@keyframes title { from { letter-spacing: 1em; opacity: 0; } to { letter-spacing: .3em; } }
.is-lost .retry { animation: rise .25s ease-out 1.73s both; }
@keyframes rise { from { transform: translateY(8px); opacity: 0; } }
/* やり直し: 0.3秒で戻す（is-lost を外し、transition で戻る） */
.fall { transition: filter .3s ease-out, transform .3s ease-out; }`,
      waapi: `await wait(240);   // 達した瞬間に止める
fall.animate([{ filter: 'grayscale(0) brightness(1)' }, { filter: 'grayscale(1) brightness(.6)' }],
  { duration: 800, easing: 'ease-out', fill: 'forwards' });
fall.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.06)' }],
  { duration: 1600, easing: 'cubic-bezier(.2, 0, .2, 1)', fill: 'forwards' });
black.animate([{ opacity: 0 }, { opacity: .8 }], { duration: 600, delay: 400, easing: 'ease-in', fill: 'both' });
title.animate([{ letterSpacing: '1em', opacity: 0 }, { letterSpacing: '.3em', opacity: 1 }],
  { duration: 500, delay: 900, easing: 'ease-out', fill: 'both' });
retry.animate([{ transform: 'translateY(8px)', opacity: 0 }, { transform: 'translateY(0)', opacity: 1 }],
  { duration: 250, delay: 1330, easing: 'ease-out', fill: 'both' });`,
      reduced: `@media (prefers-reduced-motion: reduce) {
  /* 寄らず、光らせない。色が抜けて暗くなる流れと、文字の出方（不透明度）は残す */
  .is-lost .fall { animation: drain .8s ease-out .4s both; }
  .is-lost .retry { animation: retry-fade .25s 1.73s both; }
}
@keyframes retry-fade { from { opacity: 0; } }`
    }
  },
];
