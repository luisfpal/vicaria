// Called first thing inside every tap that ends in a voice. Safari (every browser on an iPhone or iPad) lets a page
// speak only from within a tap; once it did, it may speak whenever it likes. Vicaria speaks a moment after the tap,
// when its code or an answer has arrived, and Safari dropped that without an error. An empty sentence opens the way.
let awake = false;
export function wakeVoice() {
  if (awake || typeof speechSynthesis === "undefined" || !/^Apple/.test(navigator.vendor)) return;
  awake = true;
  try { speechSynthesis.speak(new SpeechSynthesisUtterance("")); } catch { /* no voice to wake */ }
}
