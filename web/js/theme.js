// Hell / Dunkel / Wie das System. Wird als normales Skript im <head> geladen,
// damit die richtigen Farben schon vor dem ersten Bild stehen (kein Aufblitzen).
(function () {
  var KEY = 'coachd-theme';
  var media = window.matchMedia('(prefers-color-scheme: dark)');

  function choice() {
    try {
      var value = localStorage.getItem(KEY);
      return value === 'light' || value === 'dark' ? value : 'system';
    } catch (e) {
      return 'system';
    }
  }

  function apply() {
    var mode = choice();
    var dark = mode === 'dark' || (mode === 'system' && media.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#1F1F22' : '#F5F5F7');
  }

  function set(mode) {
    try {
      if (mode === 'system') localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, mode);
    } catch (e) { /* Speicher gesperrt – gilt dann nur bis zum Neustart */ }
    apply();
  }

  if (media.addEventListener) media.addEventListener('change', apply);
  else if (media.addListener) media.addListener(apply);

  window.coachdTheme = { get: choice, set: set };
  apply();
}());
