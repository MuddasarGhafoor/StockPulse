// Apply the stored theme before first paint so there is no flash.
(function () {
  try {
    var t = localStorage.getItem("sp.theme") || "system";
    var accent = localStorage.getItem("sp.accent") || "blue";
    var dark =
      t === "dark" ||
      (t === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.classList.toggle("dark", dark);
    document.documentElement.setAttribute("data-accent", accent);
  } catch (e) {}
})();
