// Optional Phase 3 native-browser checks, run after the unchanged playback sample.
export async function checkProduction({ check, assert, get, doc, win, click, change }) {
  await check('Phase 3 script review, asset reuse and append-only storyboard scenes', () => {
    click(get('open-production'));
    get('script-input').value = 'SCENE 1: Field notes\nVISUAL: A reviewed reef view.\nNARRATOR: Fish move through the reef.';
    click(get('split-script'));
    assert(get('storyboard-cards').querySelector('textarea[data-pfield="visual"]').value === 'A reviewed reef view.', 'Visual direction lost');
    get('production-asset-type').value = 'diver'; get('production-asset-name').value = 'Recurring researcher';
    click(get('create-production-asset'));
    const select = get('storyboard-cards').querySelector('[data-card-asset]');
    select.value = [...select.options].find((option) => option.textContent.includes('Recurring researcher')).value;
    click(get('storyboard-cards').querySelector('[data-production-action="use-asset"]'));
    click(get('storyboard-cards').querySelector('[data-pfield="approved"]'));
    const count = get('scene-tabs').children.length;
    click(get('storyboard-cards').querySelector('[data-production-action="create-scene"]'));
    assert(get('scene-tabs').children.length === count + 1, 'Scene was not appended');
    click(get('storyboard-cards').querySelector('[data-production-action="open-scene"]'));
    assert(get('stage-canvas').querySelector('[data-part="kneeLeft"]'), 'Reusable diver missing from created scene');
    assert(get('stage-canvas').querySelector('[data-caption]').textContent === 'Field notes', 'Authored scene title missing');
  });
  await check('Phase 3 narration cues and native subtitle preview stay distinct from audio', () => {
    click(get('prepare-narration'));
    assert(get('production-audio-tracks').textContent.includes('Unrecorded cue'), 'Unrecorded narration was not identified');
    assert(get('subtitle-preview').textContent === 'Fish move through the reef.', 'Subtitle cue is missing');
    assert(!get('subtitle-preview').hidden, 'Native subtitle preview hidden');
    assert(get('audio-source-select').options.length === 1, 'Narration audio was manufactured');
    const field = get('production-audio-tracks').querySelector('[data-audio-field="text"]');
    change(field, 'Reviewed subtitle text.');
    assert(get('subtitle-preview').textContent === 'Reviewed subtitle text.', 'Subtitle editing did not reach preview');
  });
  await check('Phase 3 export downloads are 1080p SVG and plans, with no MP4 claim', async () => {
    const links = [], blobs = new Map();
    const originalClick = win.HTMLAnchorElement.prototype.click, originalURL = win.URL.createObjectURL;
    win.HTMLAnchorElement.prototype.click = function () { links.push({ filename: this.download, url: this.href }); };
    win.URL.createObjectURL = function (blob) { const url = originalURL.call(this, blob); blobs.set(url, blob); return url; };
    try {
      click(doc.querySelector('[data-production-action="export-plan"]'));
      const plan = JSON.parse(await blobs.get(links.at(-1).url).text());
      assert(plan.output.width === 1920 && plan.output.height === 1080, 'Wrong export resolution');
      assert(plan.readiness.mp4.includes('not implemented'), 'MP4 readiness misrepresented');
      click(doc.querySelector('[data-production-action="export-frame"]'));
      const svg = await blobs.get(links.at(-1).url).text();
      assert(/^<svg[^>]*width="1920" height="1080"/.test(svg), 'Real SVG output missing');
      assert(!links.some((link) => link.filename.endsWith('.mp4')), 'Unexpected unverified MP4');
    } finally { win.HTMLAnchorElement.prototype.click = originalClick; win.URL.createObjectURL = originalURL; }
  });
}
