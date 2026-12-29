/**
 * Borsa El Mafroshat - Legacy Entry Compatibility
 * Loads catalog then controller, in order (async=false preserves order).
 */
if (typeof BORSSA_PRODUCTS === 'undefined' && !window.__borssaLegacyLoading) {
  window.__borssaLegacyLoading = true;
  const scriptProducts = document.createElement('script');
  scriptProducts.src = 'js/products.js?v=2';
  scriptProducts.async = false;
  document.head.appendChild(scriptProducts);

  const scriptBorssa = document.createElement('script');
  scriptBorssa.src = 'js/borssa.js?v=2';
  scriptBorssa.async = false;
  document.head.appendChild(scriptBorssa);
}
