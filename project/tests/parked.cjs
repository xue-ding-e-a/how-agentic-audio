const assert = require('node:assert/strict');

// The closed sheets still have real layout and paint boxes. Visibility alone
// cannot tell whether a drawer is on screen or can steal the next gesture.
module.exports = async function parked(panel) {
  await panel.and(panel.page().locator('[data-parked][inert]:not([open])')).waitFor({state:'attached'});
  assert.ok(await panel.evaluate(el => {
    const r = el.getBoundingClientRect(), style = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && (el.id === 'catalogDrawer' ? r.right <= .1 : r.left >= innerWidth-.1) &&
      style.visibility === 'visible' && style.pointerEvents === 'none' && style.willChange.includes('transform') &&
      !el.contains(document.activeElement) && !el.getAnimations().length;
  }), 'drawer is laid out, off screen, inert and at rest');
};
