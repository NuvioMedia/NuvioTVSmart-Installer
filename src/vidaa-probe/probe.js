(function () {
  "use strict";
  // Only fixed numeric test outcomes leave the page. No key values or device identifiers.
  var queue = [],
    sending = false;
  function sendNext() {
    if (sending || !queue.length) return;
    sending = true;
    var request = new XMLHttpRequest();
    request.open("GET", "/event");
    request.setRequestHeader("X-Vidaa-Event", String(queue.shift()));
    request.timeout = 3000;
    request.onloadend = function () {
      sending = false;
      sendNext();
    };
    request.send();
  }
  function report(code) {
    if (queue.length < 32) queue.push(code);
    sendNext();
  }
  report(10);
  function el(id) {
    return document.getElementById(id);
  }
  function row(label, value) {
    var r = document.createElement("div"),
      b = document.createElement("b");
    r.className = "row";
    r.textContent = label;
    r.appendChild(b);
    el("rows").appendChild(r);
    function set(x) {
      b.textContent = typeof x === "boolean" ? (x ? "yes" : "no") : String(x);
    }
    set(value);
    return set;
  }
  var v = el("v"),
    buttons = document.querySelectorAll("button"),
    i = 0;
  el("ua").textContent =
    navigator.userAgent +
    " · " +
    innerWidth +
    " × " +
    innerHeight +
    " · " +
    location.protocol;
  row("API Hisense_Exit", typeof window.Hisense_Exit === "function");
  row("MediaSource", !!window.MediaSource);
  // MIME declarations and actual playback are independent observations.
  report(window.isSecureContext ? 50 : 51);
  report(typeof window.Hisense_Exit === "function" ? 52 : 53);
  report(v.canPlayType("application/vnd.apple.mpegurl") ? 54 : 55);
  var mimes = [
    'video/mp4; codecs="avc1.42E01E"',
    'video/mp4; codecs="hvc1.1.6.L93.B0"',
    'video/webm; codecs="vp9"',
  ];
  mimes.forEach(function (mime, index) {
    var mse = window.MediaSource;
    report(60 + 4 * index + (v.canPlayType(mime) ? 0 : 1));
    report(
      62 +
        4 * index +
        (mse && mse.isTypeSupported && mse.isTypeSupported(mime) ? 0 : 1),
    );
  });
  report("audioTracks" in v ? 72 : 73);
  report("textTracks" in v ? 74 : 75);
  report(
    window.process && window.process.versions && window.process.versions.node
      ? 76
      : 77,
  );
  var wasm = row("WebAssembly", "unavailable");
  try {
    var mod = new WebAssembly.Module(
      new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]),
    );
    new WebAssembly.Instance(mod);
    wasm("instance OK");
    report(11);
  } catch (e) {
    report(12);
    if (window.WebAssembly) wasm("failed");
  }
  var workerStatus = row("Worker", "unavailable");
  function testWorker() {
    var url = URL.createObjectURL(
      new Blob(["postMessage(42)"], { type: "text/javascript" }),
    );
    var w;
    try {
      w = new Worker(url);
    } finally {
      URL.revokeObjectURL(url);
    }
    var timer = setTimeout(function () {
      finish("timeout");
    }, 4000);
    function finish(result) {
      clearTimeout(timer);
      w.terminate();
      workerStatus(result);
      report(result === "message OK" ? 13 : 14);
    }
    w.onmessage = function (e) {
      finish(e.data === 42 ? "message OK" : "failed");
    };
    w.onerror = function () {
      finish("failed");
    };
  }
  try {
    testWorker();
  } catch (e) {
    report(14);
    if (window.Worker) workerStatus("blocked");
  }
  row("Service worker", "serviceWorker" in navigator);
  row("Cache API", "caches" in window);
  row(
    "TCP / UDP (API)",
    typeof window.TCPSocket + " / " + typeof window.UDPSocket,
  );
  row(
    "audioTracks / textTracks",
    ("audioTracks" in v ? "yes" : "no") +
      " / " +
      ("textTracks" in v ? "yes" : "no"),
  );
  var store = row("Launch count", "unavailable");
  try {
    var key = "nuviotv-vidaa-lab-count",
      n = Number(localStorage.getItem(key) || 0) + 1;
    localStorage.setItem(key, String(n));
    store(localStorage.getItem(key));
    report(n > 1 ? 16 : 15);
  } catch (e) {
    report(78);
  }
  row(
    "Node / require (API)",
    (window.process && window.process.versions && window.process.versions.node
      ? "yes"
      : "no") +
      " / " +
      typeof window.require,
  );
  var db = row("IndexedDB", "pending");
  try {
    var q = indexedDB.open("nuviotv-vidaa-lab", 1);
    q.onsuccess = function () {
      q.result.close();
      db("open OK");
      report(17);
    };
    q.onerror = q.onblocked = function () {
      db("error");
      report(79);
    };
  } catch (e) {
    db("unavailable");
    report(79);
  }
  var range = row("HTTP Range · sample", "pending");
  try {
    var x = new XMLHttpRequest();
    x.open("GET", "test264.mp4");
    x.responseType = "arraybuffer";
    x.timeout = 6000;
    x.setRequestHeader("Range", "bytes=32-47");
    x.onload = function () {
      var valid =
        x.status === 206 &&
        x.response &&
        x.response.byteLength === 16 &&
        /^bytes 32-47\//.test(x.getResponseHeader("Content-Range") || "");
      report(valid ? 18 : 19);
      range(valid ? "206 OK" : "HTTP " + x.status + " · unverified");
    };
    x.onerror = x.ontimeout = function () {
      report(19);
      range("error");
    };
    x.send();
  } catch (e) {
    report(19);
    range("unavailable");
  }
  function status(t) {
    el("status").textContent = t;
  }
  var base = 0,
    advanced = false,
    failed = false;
  var seek = "",
    name = "";
  function play(k) {
    if (k === 4) {
      location.assign("/smart/index.html");
      return;
    }
    if (k === 3) {
      if (v.readyState < 1) {
        status("Start a video first.");
        return;
      }
      seek = " · seeking";
      report(base + 3);
      v.currentTime = 5;
    } else {
      base = 20 + k * 10;
      advanced = failed = false;
      report(base);
      name = ["H.264", "HEVC", "VP9"][k];
      seek = "";
      v.src = ["test264.mp4", "test265.mp4", "test.webm"][k];
      status(name + " · loading");
    }
    var attempt = base;
    var p = v.play();
    if (p && p.catch)
      p.catch(function (e) {
        if (attempt === base && e.name !== "AbortError") {
          if (!failed) report(base + 2);
          failed = true;
          status(name + " · " + e.name);
        }
      });
  }
  v.onseeked = function () {
    if (seek !== " · seeking") return;
    report(base + (Math.abs(v.currentTime - 5) < 0.6 ? 4 : 5));
    seek =
      Math.abs(v.currentTime - 5) < 0.6 ? " · seek OK" : " · seek inaccurate";
  };
  v.ontimeupdate = function () {
    if (
      !advanced &&
      !v.paused &&
      !v.seeking &&
      v.currentTime > 0.1 &&
      !v.error &&
      v.videoWidth
    ) {
      advanced = true;
      report(base + 1);
    }
    if (v.currentTime > 0 && !v.error)
      status(
        name +
          " · " +
          v.videoWidth +
          "×" +
          v.videoHeight +
          " · " +
          v.currentTime.toFixed(1) +
          " s" +
          seek,
      );
  };
  v.onerror = function () {
    if (!failed && base) report(base + 2);
    failed = true;
    status(name + " · video error " + (v.error ? v.error.code : "?"));
  };
  for (var j = 0; j < buttons.length; j++)
    (function (k) {
      buttons[k].onclick = function () {
        i = k;
        play(k);
      };
    })(j);
  var count = 4;
  var preview = new XMLHttpRequest();
  preview.open("HEAD", "/smart/index.html");
  preview.onload = function () {
    if (preview.status === 200) {
      el("smart").hidden = false;
      count = 5;
    }
  };
  preview.send();
  buttons[0].focus();
  document.addEventListener("keydown", function (e) {
    var c = e.keyCode;
    el("key").textContent = "Last key · " + e.key + " / " + c;
    if (c === 37 || c === 39) {
      i = (i + (c === 37 ? count - 1 : 1)) % count;
      buttons[i].focus();
      e.preventDefault();
    }
    if (c === 13) {
      e.preventDefault();
      if (!e.repeat) play(i);
    }
  });
})();
