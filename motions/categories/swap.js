/* モーション定義: 入れ替え。枠はそのままで、中身を1つずつ入れ替える（docs/adr/0027）。motions.js が集めて MOTIONS にする。追加したら stories/motions.stories.js にも1行足す */
import { scaleOf } from '../runtime.js';
import { demo, asset, press } from '../kit.js';

/** @typedef {import('../kit.js').Kit} Kit */

/*
 * このカテゴリの共通の決まり（ADR 0027）
 * - 画面遷移（別の画面へ移る）とは分ける。入れ替えは、枠が残り、並んだ中身を順に送る
 * - 見え方は place(d) だけで決める。d は今の1枚からの距離（+1 が次、-1 が前。送っている途中は小数）
 * - ドラッグ中は指に追従し、離すと近い1枚（速くはじけば先の1枚）へ吸い付く。端ではゴムのように戻る
 * - ◀▶ボタン、矢印キー、位置の点からも送れる。送りは途中で指を当てると、その位置で止まってつかめる
 * - 動きを減らすときは、移動・変形を使わず、不透明度の入れ替えだけにする
 */

/* 吸い付く動き（少し行き過ぎて戻る） */
const SNAP = 'cubic-bezier(.3, 1.45, .6, 1)';
/* 1枚送る時間 */
const MS = 420;
/* 中身の数 */
const COUNT = 4;
/* 端で引っ張ったときに、指の動きに対して動く割合 */
const RUBBER = .3;
/* 送りの途中を、この数に区切ってキーフレームにする（見え方が直線的でない入れ替えでも、途中の形を保つ） */
const STEPS = 12;

const clamp = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => Math.min(hi, Math.max(lo, v));

/**
 * 見え方。キーフレームにそのまま使うので、1つのモーションの中では、いつも同じ項目を返す
 * @typedef {{ transform?: string, opacity: number, zIndex: number, filter?: string }} Look
 */

/* 動きを減らすとき: 今の1枚だけを見せ、不透明度で入れ替える */
const plainLook = (/** @type {number} */ d) => (Math.abs(d) < .5 ? { opacity: 1, zIndex: 1 } : { opacity: 0, zIndex: 0 });

/**
 * 入れ替えのデモ。place が見え方、axis がドラッグの向き、step が1枚ぶんのドラッグの距離（px）
 * @param {HTMLElement} stage
 * @param {import('../types.js').Ctx} ctx
 * @param {{ place: (d: number) => Look, axis?: 'x' | 'y', step: number, frame?: string }} spec
 */
function swapDemo(stage, ctx, { place, axis = 'x', step, frame = '' }) {
  const [prevMark, nextMark] = axis === 'x' ? ['◀', '▶'] : ['▲', '▼'];
  const items = Array.from({ length: COUNT }, (_, i) => `<div class="sw-item">${asset(`アイテム ${i + 1}`)}</div>`).join('');
  const dots = Array.from({ length: COUNT }, (_, i) => `<button type="button" aria-label="${i + 1}つ目へ"></button>`).join('');
  return demo(stage, ctx, {
    cls: 'sw',
    html: `<p class="sw-hint">ドラッグ・${prevMark}${nextMark}・矢印キーで送る</p>
      <div class="sw-frame ${frame}" tabindex="0" aria-roledescription="入れ替え">${items}</div>
      <div class="sw-nav">
        <button type="button" class="sw-prev" aria-label="前へ">${prevMark}</button>
        <span class="sw-dots">${dots}</span>
        <button type="button" class="sw-next" aria-label="次へ">${nextMark}</button>
      </div>`,
    init(k) {
      const box = k.$('.sw-frame'), cards = k.$$('.sw-item'), marks = k.$$('.sw-dots button');
      const look = (/** @type {number} */ d) => (k.reduced() ? plainLook(d) : place(d));
      /* 今の位置（0 〜 COUNT-1。送っている途中とドラッグ中は小数。端で引っ張ると範囲の外へ少し出る） */
      let pos = 0;
      /** @type {{ from: number, to: number, anims: Animation[] } | null} */
      let moving = null;

      const draw = () => {
        cards.forEach((el, i) => {
          const l = look(i - pos);
          el.style.transform = l.transform ?? '';
          el.style.filter = l.filter ?? '';
          el.style.opacity = String(l.opacity);
          el.style.zIndex = String(l.zIndex);
        });
        const now = clamp(Math.round(pos), 0, COUNT - 1);
        marks.forEach((m, i) => m.classList.toggle('is-now', i === now));
      };
      /* 送りの途中で止める。止めた瞬間の位置から、ドラッグや次の送りを始められる */
      const halt = () => {
        if (!moving) return;
        const progress = Number(moving.anims[0]?.effect?.getComputedTiming().progress ?? 1);
        pos = moving.from + (moving.to - moving.from) * progress;
        moving.anims.forEach(x => x.cancel());
        moving = null;
        draw();
      };
      /* from から to まで、位置を細かく区切ったキーフレームで送る（イージングは全体にかける） */
      const path = (/** @type {number} */ i, /** @type {number[]} */ stops) => stops.map(p => look(i - p));
      const sweep = (/** @type {number[]} */ stops, /** @type {number} */ ms, /** @type {string} */ easing) => {
        const [from, to] = [stops[0], stops[stops.length - 1]];
        pos = to;
        draw();
        const anims = cards.map((el, i) => k.a(el, path(i, stops), ms, { easing, fill: 'none' }));
        const run = moving = { from, to, anims };
        return k.done(anims).finally(() => { if (moving === run) moving = null; }).catch(() => {});
      };
      /* target へ送る。動きを減らすときは、今と行き先の2枚を不透明度で入れ替える */
      const go = (/** @type {number} */ target) => {
        halt();
        const to = clamp(target, 0, COUNT - 1), from = pos;
        if (k.reduced()) return sweep([from, to], 200, 'linear');
        const stops = Array.from({ length: STEPS + 1 }, (_, s) => from + (to - from) * s / STEPS);
        return sweep(stops, MS + Math.min(2, Math.abs(to - from) - 1) * 120, SNAP);
      };
      /* 端でそれ以上送ろうとしたら、少しだけ出てゴムのように戻る。動きを減らすときは枠の縁で知らせる */
      const bump = (/** @type {number} */ dir) => {
        halt();
        if (k.reduced()) return k.done([k.a(box, [{ boxShadow: 'inset 0 0 0 2px rgba(255, 255, 255, .6)' }, { boxShadow: 'inset 0 0 0 2px rgba(255, 255, 255, 0)' }], 320, { fill: 'none' })]);
        return sweep([pos, pos + dir * .18, pos], 320, 'ease-out');
      };
      const move = (/** @type {number} */ dir) => {
        const now = Math.round(pos);
        return (now + dir < 0 || now + dir > COUNT - 1) ? bump(dir) : go(now + dir);
      };

      /* ドラッグ: 指に追従し、離したら速さを足した先の1枚へ吸い付く */
      /** @type {{ id: number, at: number, start: number, scale: number, last: { t: number, v: number }[] } | null} */
      let drag = null;
      const coord = (/** @type {PointerEvent} */ e) => (axis === 'x' ? e.clientX : e.clientY);
      box.addEventListener('pointerdown', e => {
        if (k.busy()) return;
        halt();
        box.setPointerCapture(e.pointerId);
        box.classList.add('is-dragging');
        drag = { id: e.pointerId, at: coord(e), start: pos, scale: scaleOf(stage), last: [{ t: e.timeStamp, v: coord(e) }] };
      });
      box.addEventListener('pointermove', e => {
        if (!drag || e.pointerId !== drag.id) return;
        drag.last = [...drag.last.slice(-4), { t: e.timeStamp, v: coord(e) }];
        if (k.reduced()) return;
        let p = drag.start - (coord(e) - drag.at) / drag.scale / step;
        if (p < 0) p *= RUBBER;
        if (p > COUNT - 1) p = COUNT - 1 + (p - (COUNT - 1)) * RUBBER;
        pos = p;
        draw();
      });
      const release = (/** @type {PointerEvent} */ e) => {
        if (!drag || e.pointerId !== drag.id) return;
        const { last, at, scale, start } = drag;
        drag = null;
        box.classList.remove('is-dragging');
        const [a, b] = [last[0], last[last.length - 1]];
        const speed = b.t > a.t ? (b.v - a.v) / (b.t - a.t) / scale : 0;   // px/ms
        const moved = (coord(e) - at) / scale;
        // 動きを減らすときは追従させないので、向きだけで1枚送る
        if (k.reduced()) { if (Math.abs(moved) > 30) move(moved < 0 ? 1 : -1); return; }
        const flung = pos - speed * 180 / step;   // 速くはじくほど先まで送る
        go(Math.abs(moved) < 4 ? Math.round(start) : Math.round(flung));
      };
      box.addEventListener('pointerup', release);
      box.addEventListener('pointercancel', release);
      box.addEventListener('keydown', e => {
        const dir = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (!dir) return;
        e.preventDefault();
        move(dir);
      });
      const [prev, next] = [k.$('.sw-prev'), k.$('.sw-next')];
      for (const [btn, dir] of /** @type {[HTMLElement, number][]} */ ([[prev, -1], [next, 1]])) {
        btn.addEventListener('pointerdown', () => press(k, btn));
        btn.addEventListener('click', () => move(dir));
      }
      marks.forEach((m, i) => m.addEventListener('click', () => go(i)));
      draw();
      return { move, go };
    },
    /* 見本: 1枚ずつ最後まで送り、端で跳ね返り、最初へまとめて戻る */
    autoplay: async (k, { move, go }) => {
      for (let i = 0; i < COUNT; i++) {
        await k.wait(i ? 450 : 350);
        await move(1);
      }
      await k.wait(400);
      await go(0);
    },
  });
}

/*
 * 表示用のコード。見え方（place）だけがモーションごとに違う。
 * CSS は、JS が各アイテムに入れる --d（今の1枚からの距離）と --a（その絶対値）で見え方を書く
 */
const code = (/** @type {string} */ css, /** @type {string} */ place) => ({
  css: `/* JS で各アイテムに --d（今の1枚からの距離。+1 が次、-1 が前。送り途中は小数）と --a（その絶対値）を入れる */
.item {
${css}
  transition: transform .42s cubic-bezier(.3, 1.45, .6, 1), opacity .42s, filter .42s;
}
/* ドラッグ中は指に追従させる（--d を pointermove ごとに書き換える） */
.is-dragging .item { transition: none; }`,
  waapi: `// d は今の1枚からの距離（+1 が次、-1 が前。送り途中は小数）
const place = d => (${place});
// from → to を細かく区切ったキーフレームにして、全体に吸い付くイージングをかける
const stops = Array.from({ length: 13 }, (_, s) => from + (to - from) * s / 12);
items.forEach((el, i) => el.animate(stops.map(p => place(i - p)),
  { duration: 420, easing: 'cubic-bezier(.3, 1.45, .6, 1)' }));`,
  reduced: `@media (prefers-reduced-motion: reduce) {
  /* 動かさず、今の1枚だけを不透明度で入れ替える。端に当たったら枠の縁で知らせる */
  .item { transform: none; filter: none; opacity: 0; transition: opacity .2s linear; }
  .item.is-now { opacity: 1; }
  .frame.is-edge { animation: edge .32s; }
}
@keyframes edge { from { box-shadow: inset 0 0 0 2px rgba(255, 255, 255, .6); } }`,
});

const NOTE = '端でそれ以上送ると、ゴムのように少し出て戻る。送りの途中で指を当てると、その位置で止まってつかめる。自分で操作するときは「ループ」をオフにする。';

/** @type {import('../types.js').Motion[]} */
export const SWAP_MOTIONS = [
  {
    id: 'swap-slide',
    cat: 'swap',
    name: '横に送る',
    feel: '素直・軽快',
    use: '同じ枠の中で、並んだ中身を左右に送る。タブの中身、ページ送り',
    ms: MS,
    msLabel: '1つ送って吸い付くまで',
    easing: SNAP,
    desc: `枠の中で、中身が横一列に並んでいる。ドラッグすると指についてきて、離すと近い1つ（速くはじけば先の1つ）へ、少し行き過ぎてから吸い付く。${NOTE}`,
    setup: (stage, ctx) => swapDemo(stage, ctx, {
      step: 212, frame: 'is-clip',
      place: d => ({ transform: `translateX(${d * 212}px)`, opacity: 1, zIndex: 1 }),
    }),
    code: code('  transform: translateX(calc(var(--d) * 212px));', "{ transform: `translateX(${d * 212}px)` }"),
  },
  {
    id: 'swap-sink',
    cat: 'swap',
    name: '縦に入れ替える（下へ抜けて、下から入る）',
    feel: '静か・積み替え',
    use: '同じ枠の中で、今の中身を下へ沈め、次の中身を下から浮かせる。項目の詳細、カードの入れ替え',
    ms: MS,
    msLabel: '1つ入れ替えて吸い付くまで',
    easing: SNAP,
    desc: `今の中身は、小さくなりながら下へ抜けて消え、次の中身は下から浮かび上がってくる。どちらに送っても、出入りは下側から。上へドラッグすると次、下へドラッグすると前へ送る。${NOTE}`,
    setup: (stage, ctx) => swapDemo(stage, ctx, {
      step: 160, axis: 'y', frame: 'is-clip',
      place: d => {
        const a = Math.abs(d);
        return { transform: `translateY(${Math.min(a, 1.2) * 150}px) scale(${1 - Math.min(a, 1) * .08})`, opacity: clamp(1 - a * 1.3, 0, 1), zIndex: d > 0 ? 2 : 1 };
      },
    }),
    code: code(`  transform: translateY(calc(min(var(--a), 1.2) * 150px)) scale(calc(1 - min(var(--a), 1) * .08));
  opacity: clamp(0, 1 - var(--a) * 1.3, 1);`,
    "{ transform: `translateY(${Math.min(Math.abs(d), 1.2) * 150}px) scale(${1 - Math.min(Math.abs(d), 1) * .08})`, opacity: Math.max(0, 1 - Math.abs(d) * 1.3) }"),
  },
  {
    id: 'swap-depth',
    cat: 'swap',
    name: '奥行きで入れ替える',
    feel: '没入・奥へ',
    use: '同じ枠の中で、今の中身を奥へ下げ、次の中身を手前から出す。章や面の切り替え',
    ms: MS,
    msLabel: '1つ入れ替えて吸い付くまで',
    easing: SNAP,
    desc: `今の中身は小さく暗くなりながら奥へ下がり、次の中身は大きい状態から手前に降りてくる。横へドラッグすると、奥行きの位置が指についてくる。${NOTE}`,
    setup: (stage, ctx) => swapDemo(stage, ctx, {
      step: 160,
      place: d => (d < 0
        ? { transform: `scale(${1 + Math.max(d, -1.2) * .35})`, opacity: clamp(1 + d * 1.2, 0, 1), filter: `brightness(${1 + Math.max(d, -1) * .5})`, zIndex: 1 }
        : { transform: `scale(${1 + Math.min(d, 1.2) * .45})`, opacity: clamp(1 - d * 1.4, 0, 1), filter: 'brightness(1)', zIndex: 2 }),
    }),
    code: code(`  /* 前（--d < 0）は奥へ小さく暗く、次（--d > 0）は手前から大きく。sign で向きを分ける */
  --back: max(0, -1 * var(--d));
  --front: max(0, var(--d));
  transform: scale(calc(1 - var(--back) * .35 + var(--front) * .45));
  opacity: clamp(0, 1 - var(--back) * 1.2 - var(--front) * 1.4, 1);
  filter: brightness(calc(1 - min(var(--back), 1) * .5));`,
    "d < 0 ? { transform: `scale(${1 + d * .35})`, opacity: Math.max(0, 1 + d * 1.2), filter: `brightness(${1 + Math.max(d, -1) * .5})` } : { transform: `scale(${1 + d * .45})`, opacity: Math.max(0, 1 - d * 1.4), filter: 'brightness(1)' }"),
  },
  {
    id: 'swap-stack',
    cat: 'swap',
    name: '重ねたカードをめくる',
    feel: '手触り・束',
    use: '束から1枚ずつめくるように入れ替える。持ち物や記録を1件ずつ見る',
    ms: MS,
    msLabel: '1枚めくって吸い付くまで',
    easing: SNAP,
    desc: `カードが少しずつずれて重なっている。一番上のカードは、傾きながら横へ抜けていき、下のカードが一段ずつ繰り上がる。前へ送ると、抜けたカードが傾きながら戻ってきて、上に重なる。${NOTE}`,
    setup: (stage, ctx) => swapDemo(stage, ctx, {
      step: 150, frame: 'is-card',
      place: d => (d < 0
        ? { transform: `translate(${d * 240}px, ${d * -14}px) rotate(${d * 14}deg) scale(1)`, opacity: clamp(1.6 + d, 0, 1), zIndex: 100 - Math.round(d * 10) }
        : { transform: `translate(0, ${Math.min(d, 3) * 14}px) rotate(0deg) scale(${1 - Math.min(d, 3) * .07})`, opacity: clamp(3 - d, 0, 1), zIndex: 100 - Math.round(d * 10) }),
    }),
    code: code(`  /* 前（--d < 0）は傾きながら横へ抜け、次（--d > 0）は下に重なって少しずつ小さく */
  --out: min(0, var(--d));
  --under: clamp(0, var(--d), 3);
  transform: translate(calc(var(--out) * 240px), calc(var(--out) * -14px + var(--under) * 14px))
    rotate(calc(var(--out) * 14deg)) scale(calc(1 - var(--under) * .07));
  /* 抜けたカード（1枚以上前）と、奥すぎるカード（3枚より後）は消す */
  opacity: clamp(0, min(1.6 + var(--d), 3 - var(--d)), 1);
  /* 重なり順（z-index）は、--d が小さいほど上。JS で入れる */`,
    "d < 0 ? { transform: `translate(${d * 240}px, ${d * -14}px) rotate(${d * 14}deg) scale(1)`, opacity: Math.min(1, Math.max(0, 1.6 + d)), zIndex: 100 - Math.round(d * 10) } : { transform: `translate(0, ${Math.min(d, 3) * 14}px) rotate(0deg) scale(${1 - Math.min(d, 3) * .07})`, opacity: Math.min(1, Math.max(0, 3 - d)), zIndex: 100 - Math.round(d * 10) }"),
  },
  {
    id: 'swap-focus',
    cat: 'swap',
    name: '中央を大きく見せる',
    feel: '選ぶ・見比べる',
    use: '並んだ中から1つを選ぶ。前後の中身も見せたまま、中央の1つを大きく明るく',
    ms: MS,
    msLabel: '1つ送って吸い付くまで',
    easing: SNAP,
    desc: `横に並んだ中で、中央の1つが大きく明るく、左右は小さく暗い。送ると、中央へ来たものが大きくなり、外れたものが小さく暗くなる。前後が見えているので、次に何があるかがわかる。${NOTE}`,
    setup: (stage, ctx) => swapDemo(stage, ctx, {
      step: 120, frame: 'is-card',
      place: d => {
        const a = Math.abs(d);
        return { transform: `translateX(${d * 118}px) scale(${1 - Math.min(a, 1.5) * .22})`, opacity: clamp(1.4 - a * .35, 0, 1), filter: `brightness(${1 - Math.min(a, 1) * .45})`, zIndex: 100 - Math.round(a * 10) };
      },
    }),
    code: code(`  transform: translateX(calc(var(--d) * 118px)) scale(calc(1 - min(var(--a), 1.5) * .22));
  filter: brightness(calc(1 - min(var(--a), 1) * .45));
  opacity: clamp(0, 1.4 - var(--a) * .35, 1);
  /* 重なり順（z-index）は、中央に近いほど上。JS で入れる */`,
    "{ transform: `translateX(${d * 118}px) scale(${1 - Math.min(Math.abs(d), 1.5) * .22})`, opacity: Math.min(1, Math.max(0, 1.4 - Math.abs(d) * .35)), filter: `brightness(${1 - Math.min(Math.abs(d), 1) * .45})`, zIndex: 100 - Math.round(Math.abs(d) * 10) }"),
  },
];
