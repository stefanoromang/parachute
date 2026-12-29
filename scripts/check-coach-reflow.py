"""Optional offline Chromium check for the practice card's real height reports. No Electron."""

from pathlib import Path

from playwright.sync_api import sync_playwright


COACH = Path(__file__).resolve().parents[1] / "app" / "coach.html"
BRIDGE = """{
  window.sky = {
    on() {},
    send(name, height) {
      if (name === 'height') document.body.dataset.report = `${innerWidth}:${height}`;
    },
    async invoke(name, action) {
      if (name === 'settings') return {platform:'linux', locale:'en'};
      if (name === 'setup' && action === 'card') return {
        id:2, at:1, title:'Found the text size control?', text:'If not, try again or skip this task.',
        back:'Back', retry:'Try again', confirm:'I saw it', skip:'Skip', next:'Continue'
      };
      throw Error('Unexpected fixture request');
    }
  };
}"""
MEASURE = """() => ({
  width:innerWidth, height:innerHeight, body:document.body.offsetHeight,
  report:document.body.dataset.report,
  hits:[...document.querySelectorAll('#row button')].map(button => {
    const r=button.getBoundingClientRect();
    return !button.disabled && r.width>0 && r.height>0 && r.left>=0 && r.top>=0 &&
      r.right<=innerWidth && r.bottom<=innerHeight &&
      button.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
  })
})"""


def run():
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True, chromium_sandbox=True, args=["--disable-background-networking"])
        context = browser.new_context(offline=True, service_workers="block", viewport={"width": 660, "height": 146})
        page = context.new_page()
        page.set_default_timeout(3000)
        page.add_init_script(BRIDGE)
        page.goto(COACH.as_uri())
        page.get_by_role('button', name='I saw it').wait_for()
        page.evaluate('document.fonts.ready')
        measured = []
        for width in (660, 304, 224):
            # Hold the last acknowledged native height through the width change.
            # Only the shipped ResizeObserver can supply the next height.
            old = page.viewport_size['height']
            page.set_viewport_size({'width': width, 'height': old})
            page.locator(f'body[data-report^="{width}:"]').wait_for(state='attached')
            before = page.evaluate(MEASURE)
            reported = int(before['report'].split(':')[1])
            assert before['width'] == width and reported == before['body'], before
            if width == 304:
                assert reported > old and before['hits'][-1] is False, before
            page.set_viewport_size({'width': width, 'height': max(120, min(320, reported))})
            after = page.evaluate(MEASURE)
            assert after['height'] == reported and after['hits'] == [True] * 4, after
            measured.append((width, old, reported))
        browser.close()
        print('Practice reflow (viewport width, old height, observed body height):', measured)


if __name__ == '__main__':
    run()
