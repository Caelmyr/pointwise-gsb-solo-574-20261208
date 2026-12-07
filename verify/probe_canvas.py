import sys, asyncio
sys.path.insert(0, '/opt/pointwise-env/site-packages')
from playwright.sync_api import sync_playwright

# values from the JS prototype
drafts = {
 'minus1': [[156,75,103,112],[156,75,103,223],[87,103,168,223],[67,162,136,112]],
 'zero':   [[156,75,103,223],[129,82,133,223],[70,140,155,223],[0,0,0,0]],
}
bgs = [[20,40,80],[240,80,20]]
formula = lambda p,bg: [round((p[k]*p[3] + bg[k]*(255-p[3]))/255) for k in range(3)]

with sync_playwright() as pw:
    b = pw.chromium.launch(headless=True)
    pg = b.new_page()
    pg.goto('about:blank')
    res = pg.evaluate("""async ({drafts,bgs}) => {
      const out = {};
      for (const [key, pix] of Object.entries(drafts)) {
        const c = document.createElement('canvas'); c.width=4; c.height=1;
        const ctx = c.getContext('2d');
        const img = new ImageData(new Uint8ClampedArray(pix.flat()), 4, 1);
        ctx.putImageData(img,0,0);
        // encode via the page's own CompressionStream? simpler: toDataURL png -> decode
        const url = c.toDataURL('image/png');
        const blob = await (await fetch(url)).blob();
        const bm = await createImageBitmap(blob);
        const dec = document.createElement('canvas'); dec.width=4; dec.height=1;
        const dctx = dec.getContext('2d'); dctx.drawImage(bm,0,0);
        const decData = [...dctx.getImageData(0,0,4,1).data];
        out[key] = {decoded: [], canvasComp: {}};
        for (let j=0;j<4;j++) out[key].decoded.push(decData.slice(j*4,j*4+4));
        for (const bg of bgs) {
          const sc = document.createElement('canvas'); sc.width=4; sc.height=1;
          const sctx = sc.getContext('2d');
          sctx.fillStyle = `rgb(${bg.join(',')})`; sctx.fillRect(0,0,4,1);
          sctx.drawImage(dec,0,0);
          const cd = [...sctx.getImageData(0,0,4,1).data];
          out[key].canvasComp[bg.join(',')] = [0,1,2,3].map(j=>[cd[j*4],cd[j*4+1],cd[j*4+2]]);
        }
      }
      return out;
    }""", {"drafts": drafts, "bgs": bgs})
    for key, d in res.items():
        print(key, 'decode exact:', d['decoded'] == drafts[key], d['decoded'])
        for bg in bgs:
            bk = ','.join(map(str,bg))
            cv = d['canvasComp'][bk]
            fm = [formula(p,bg) for p in drafts[key]]
            print(' bg', bk)
            for j in range(4):
                flag = 'OK ' if cv[j]==fm[j] else 'DIFF'
                print('  T%d'%j, flag, 'canvas', cv[j], 'formula', fm[j])
    b.close()
