// Runs before the first paint: the look you chose here, else the one Sol last told this page about, else the device's.
(function () {
  try {
    var root = document.documentElement.dataset;
    var mine = JSON.parse(localStorage.getItem("theoria-look") || "{}");
    var sol = JSON.parse(localStorage.getItem("sol-settings") || "{}");
    var theme = mine.theme && mine.theme !== "sol" ? mine.theme : sol.scheme;
    if (theme === "light" || theme === "dark") root.uiTheme = theme;
    if (sol.density === "compact") root.uiDensity = "compact";
    if (mine.text === "large" || mine.text === "larger")
      root.readText = mine.text;
    else if (mine.text === "small") root.readText = "small";
    if (mine.wide) root.readWide = "";
  } catch {
    /* storage blocked: defaults */
  }
})();
