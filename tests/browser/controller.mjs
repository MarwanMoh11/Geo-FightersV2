/** Standard browser gamepad fixture shared by gameplay and lobby checks. */
export function attach() {
  const pad = (window.testPad = {
    index: 0,
    mapping: 'standard',
    connected: true,
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
  });
  Object.defineProperty(navigator, 'getGamepads', { value: () => [pad.connected ? pad : null] });
}
export function press(page, button) {
  return page.evaluate(async (code) => {
    const frame = () => new Promise((done) => requestAnimationFrame(done));
    const target = window.testPad.buttons[code];
    target.pressed = true;
    for (let i = 0; i < 5; i++) await frame();
    target.pressed = false;
    for (let i = 0; i < 5; i++) await frame();
  }, button);
}
