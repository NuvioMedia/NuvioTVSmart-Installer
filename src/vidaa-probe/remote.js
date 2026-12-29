(function () {
  "use strict";
  var keys = [
    null,
    ["ArrowUp", 38],
    ["ArrowLeft", 37],
    ["ArrowRight", 39],
    ["ArrowDown", 40],
    ["Enter", 13],
    ["Backspace", 8],
    ["MediaPlayPause", 463],
    ["Unidentified", 428],
    ["Unidentified", 427],
  ];
  var failures = 0;
  function press(key) {
    var target = document.activeElement || document.body;
    function emit(type) {
      var event = new KeyboardEvent(type, {
        key: key[0],
        code: key[0],
        keyCode: key[1],
        which: key[1],
        bubbles: true,
        cancelable: true,
      });
      if (event.keyCode !== key[1])
        Object.defineProperty(event, "keyCode", { value: key[1] });
      target.dispatchEvent(event);
    }
    emit("keydown");
    setTimeout(function () {
      emit("keyup");
    }, 80);
  }
  function poll() {
    if (document.hidden) return setTimeout(poll, 800);
    var xhr = new XMLHttpRequest();
    xhr.open("GET", "/remote");
    xhr.setRequestHeader("X-Vidaa-Poll", "1");
    xhr.timeout = 1500;
    xhr.onloadend = function () {
      if (xhr.status === 204) {
        failures = 0;
        var key = keys[Number(xhr.getResponseHeader("X-Vidaa-Key"))];
        if (key) press(key);
      } else failures++;
      if (failures < 10) setTimeout(poll, failures ? 1200 : 240);
    };
    xhr.send();
  }
  poll();
})();
