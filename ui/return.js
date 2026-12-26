// Only served on the loopback demo server. Never included in the standalone tour.
if (/^#[0-9a-f]{64}$/.test(location.hash)) sessionStorage.setItem("access", location.hash.slice(1));
history.replaceState(null, "", "/tour/");
document.getElementById("return").hidden = !sessionStorage.getItem("access");
