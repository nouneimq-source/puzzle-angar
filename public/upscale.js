// Улучшение фото до 4K нейросетью прямо в браузере.
// Модель ESRGAN-medium (RDN, UpscalerJS, MIT) на TensorFlow.js. Всё лежит на нашем сервере,
// поэтому работает и через VPN/фильтры. Картинка никуда не отправляется до создания комнаты.
(function () {
  const TF_URL = '/vendor/tf-4.22.0.min.js';
  const MODEL_URL = (s) => `/models/esrgan-medium-1.0.0/x${s}/model.json`;
  const TARGET = 3840; // длинная сторона 4K UHD
  const TILE = 128;    // кусок, который за раз подаётся в сеть (как при обучении)
  const PAD = 8;       // перекрытие, чтобы не было швов между кусками

  let tfPromise = null;
  function loadTf() {
    if (window.tf) return Promise.resolve(window.tf);
    if (!tfPromise) tfPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = TF_URL; s.async = true;
      s.onload = () => (window.tf ? resolve(window.tf) : reject(new Error('нейросеть не загрузилась')));
      s.onerror = () => { tfPromise = null; reject(new Error('не удалось скачать нейросеть, проверь интернет')); };
      document.head.appendChild(s);
    });
    return tfPromise;
  }

  async function initBackend(tf) {
    for (const b of ['webgl', 'cpu']) {
      try { if (await tf.setBackend(b)) { await tf.ready(); return b; } } catch (e) {}
    }
    throw new Error('браузер не поддерживает вычисления нейросети');
  }

  const models = {};
  function loadModel(tf, s) {
    if (!models[s]) models[s] = tf.loadLayersModel(MODEL_URL(s)).catch((e) => { delete models[s]; throw e; });
    return models[s];
  }

  // План: какие проходы сети сделать. x4 дешевле (вход меньше), x2 бережнее к уже приличным фото.
  // Совсем маленькие картинки проходят сеть дважды.
  function plan(w, h) {
    const L0 = Math.max(w, h);
    if (L0 >= TARGET) return null;
    const passes = [];
    let cw = w, ch = h;
    while (passes.length < 2) {
      const L = Math.max(cw, ch);
      if (L >= TARGET || (passes.length && L >= TARGET * 0.6)) break;
      const scale = L * 2.83 < TARGET ? 4 : 2;
      const k = Math.min(1, TARGET / scale / L); // большие фото слегка уменьшаем до входа сети
      const iw = Math.max(1, Math.round(cw * k)), ih = Math.max(1, Math.round(ch * k));
      passes.push({ scale, iw, ih });
      cw = iw * scale; ch = ih * scale;
    }
    return { passes, ow: Math.round(w * TARGET / L0), oh: Math.round(h * TARGET / L0) };
  }

  const nextFrame = () => new Promise((r) => setTimeout(r, 0));

  // Один проход сети по картинке кусками
  async function pass(tf, model, src, P, S, tick, isCancelled) {
    const inp = document.createElement('canvas'); inp.width = P.iw; inp.height = P.ih;
    const ictx = inp.getContext('2d', { willReadFrequently: true });
    ictx.imageSmoothingQuality = 'high';
    ictx.drawImage(src, 0, 0, P.iw, P.ih);
    const out = document.createElement('canvas'); out.width = P.iw * S; out.height = P.ih * S;
    const octx = out.getContext('2d');
    const tiles = [];
    for (let y = 0; y < P.ih; y += TILE) for (let x = 0; x < P.iw; x += TILE) tiles.push([x, y, Math.min(TILE, P.iw - x), Math.min(TILE, P.ih - y)]);
    for (let i = 0; i < tiles.length; i++) {
      if (isCancelled && isCancelled()) throw new Error('cancel');
      const [x, y, tw, th] = tiles[i];
      const rx = Math.max(0, x - PAD), ry = Math.max(0, y - PAD);
      const rw = Math.min(P.iw, x + tw + PAD) - rx, rh = Math.min(P.ih, y + th + PAD) - ry;
      const data = ictx.getImageData(rx, ry, rw, rh);
      const res = tf.tidy(() => {
        const t = tf.browser.fromPixels(data, 3).toFloat().expandDims(0);
        let o = model.predict(t);
        if (Array.isArray(o)) o = o[0];
        return o.squeeze([0]).clipByValue(0, 255).round().toInt();
      });
      const px = await res.data(); res.dispose();
      const RW = rw * S, RH = rh * S;
      const rgba = new Uint8ClampedArray(RW * RH * 4);
      for (let j = 0, k = 0; j < px.length; j += 3, k += 4) { rgba[k] = px[j]; rgba[k + 1] = px[j + 1]; rgba[k + 2] = px[j + 2]; rgba[k + 3] = 255; }
      const ox = (x - rx) * S, oy = (y - ry) * S;
      octx.putImageData(new ImageData(rgba, RW, RH), rx * S, ry * S, ox, oy, tw * S, th * S);
      tick(tw * th);
      await nextFrame();
    }
    inp.width = inp.height = 0;
    return out;
  }

  // img: картинка или canvas размером w×h. onProgress(0..1, текст). isCancelled() -> bool.
  async function run(img, w, h, onProgress, isCancelled) {
    const p = plan(w, h);
    if (!p) throw new Error('картинка уже 4K');
    const say = (f, t) => onProgress && onProgress(f, t);

    say(0, 'Загружаем нейросеть…');
    const tf = await loadTf();
    const backend = await initBackend(tf);

    const total = p.passes.reduce((a, P) => a + P.iw * P.ih, 0);
    let donepx = 0, ticks = 0;
    const t0 = performance.now();
    const tick = (n) => {
      donepx += n; ticks++;
      const f = donepx / total, el = (performance.now() - t0) / 1000;
      const left = ticks >= 3 ? Math.max(0, Math.round(el / f - el)) : null;
      say(f, `Улучшаем фото… ${Math.floor(f * 100)}%` + (left != null ? ` · ещё ~${left < 60 ? left + ' с' : Math.ceil(left / 60) + ' мин'}` : '') + (backend === 'cpu' ? ' (без видеокарты, будет долго)' : ''));
    };

    let cur = img;
    for (const P of p.passes) {
      const model = await loadModel(tf, P.scale);
      if (isCancelled && isCancelled()) throw new Error('cancel');
      const next = await pass(tf, model, cur, P, P.scale, tick, isCancelled);
      if (cur !== img) cur.width = cur.height = 0; // освобождаем память (важно на iPhone)
      cur = next;
    }

    // доводим до ровно 4K по длинной стороне
    if (cur.width === p.ow && cur.height === p.oh) return cur;
    const result = document.createElement('canvas'); result.width = p.ow; result.height = p.oh;
    const rctx = result.getContext('2d'); rctx.imageSmoothingQuality = 'high';
    rctx.drawImage(cur, 0, 0, p.ow, p.oh);
    cur.width = cur.height = 0;
    return result;
  }

  window.Upscale = { TARGET, plan, run };
})();
