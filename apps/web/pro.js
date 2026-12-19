// Circle Pro page. Checkout itself opens from the Library (Go Pro), which knows the
// account; Dodo Payments sends people back here with ?paid=1 once they've paid.
(function () {
  const status = document.getElementById("status");
  if (new URLSearchParams(location.search).get("paid") === "1") {
    status.textContent = "Thank you. Pro is yours: it shows in your Circle Library within a few seconds.";
    history.replaceState(null, "", location.pathname);
  }
})();
