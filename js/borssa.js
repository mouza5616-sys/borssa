/**
 * بورصة للمفروشات - Borsa El Mafroshat
 * الكود البرمجي التفاعلي المحمي والآمن (Security Hardened E-Commerce Controller)
 */

// المفاتيح والمتغيرات العامة
const STORAGE_CART_KEY = 'borssa_cart_v2';
const STORAGE_WISHLIST_KEY = 'borssa_wishlist_v2';
const STORAGE_RECENTLY_VIEWED_KEY = 'borssa_recently_viewed_v1';
const RECENTLY_VIEWED_LIMIT = 8;

let cart = [];
let wishlist = [];
let recentlyViewed = [];
let lastFocusedElement = null;
let activeCategory = 'all';
let searchQuery = '';
let sortBy = 'featured';
let priceRange = 'all';
let activeCoupon = null;
let selectedGovernorate = 'cairo';
let selectedPaymentMethod = 'cash';
let isCheckoutSubmitting = false;
let isContactSubmitting = false;

// --------------------------------------------------------------------------
// دوال الحماية والتعقيم وتنسيق البيانات (Sanitization & Security Utilities)
// --------------------------------------------------------------------------
function formatCurrency(amount) {
  const cleanNumber = Number(amount) || 0;
  return `${cleanNumber.toLocaleString('ar-EG')} جنيه`;
}

/**
 * تعقيم النصوص البرمجية لمنع هجمات Cross-Site Scripting (XSS)
 */
function sanitize(str) {
  if (typeof str !== 'string') return String(str || '');
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;')
    .replace(/\//g, '&#x2F;')
    .trim()
    .slice(0, 500); // منع هجمات Buffer / Memory Flooding
}

/**
 * تعقيم نصوص الحقول قبل إرسالها لواتساب لمنع كسر البروتوكول
 */
function sanitizeInputText(value, maxLength = 200) {
  return String(value || '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/[*_~`]/g, '')
    .trim()
    .slice(0, maxLength);
}

// صورة آمنة: روابط https من Unsplash فقط، غير كده صورة افتراضية
const FALLBACK_IMAGE = 'https://images.unsplash.com/photo-1600121848594-d8644e57abab?auto=format&fit=crop&w=800&q=80';
function safeImageUrl(url) {
  try {
    const u = new URL(String(url || ''));
    if (u.protocol === 'https:' && u.hostname === 'images.unsplash.com') return u.href;
  } catch (e) { /* رابط غير صالح */ }
  return FALLBACK_IMAGE;
}
function safeNumber(value, fallback = 0) { const n = Number(value); return Number.isFinite(n) ? n : fallback; }
function productDiscount(product) {
  const price = safeNumber(product.price), orig = safeNumber(product.originalPrice);
  return (orig > price && price > 0) ? Math.round(((orig - price) / orig) * 100) : 0;
}
function cartItemPrice(item) {
  const product = BORSSA_PRODUCTS.find(p => p.id === item.productId);
  return product ? safeNumber(product.price) : 0;
}
function whatsappUrl(message) {
  const number = String(STORE_CONFIG.whatsapp || '').replace(/\D/g, '');
  return `https://wa.me/${number}?text=${encodeURIComponent(message)}`;
}
// تطبيع رقم الهاتف: أرقام عربية و+20 و0020
function normalizeEgyptianPhone(value) {
  let phone = String(value || '').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[\s\-()]/g, '');
  if (phone.startsWith('+20')) phone = '0' + phone.slice(3);
  else if (phone.startsWith('0020')) phone = '0' + phone.slice(4);
  else if (/^20(10|11|12|15)\d{8}$/.test(phone)) phone = '0' + phone.slice(2);
  return phone;
}

function setFieldError(field, message) {
  if (!field) return;
  const err = document.getElementById(field.id + 'Error');
  field.setAttribute('aria-invalid', message ? 'true' : 'false');
  field.classList.toggle('input-invalid', Boolean(message));
  if (err) { err.textContent = message || ''; err.hidden = !message; }
}
function clearFieldErrorOnInput(field) {
  field?.addEventListener('input', () => setFieldError(field, ''));
}

function showToast(message, type = 'success') {
  const container = document.getElementById('toastContainer');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;

  const iconClass = type === 'success' ? 'fas fa-check-circle' :
                     type === 'error' ? 'fas fa-exclamation-circle' :
                     type === 'warning' ? 'fas fa-exclamation-triangle' : 'fas fa-info-circle';

  toast.innerHTML = `
    <i class="${iconClass}"></i>
    <span>${sanitize(message)}</span>
  `;

  container.appendChild(toast);
  requestAnimationFrame(() => toast.classList.add('show'));

  setTimeout(() => {
    toast.classList.remove('show');
    setTimeout(() => toast.remove(), 350);
  }, 3500);
}

// فتح/إغلاق النوافذ مع إدارة التركيز لقارئات الشاشة ولوحة المفاتيح
function rememberFocus() { lastFocusedElement = document.activeElement; }
function restoreFocus() {
  if (lastFocusedElement && document.contains(lastFocusedElement)) lastFocusedElement.focus();
  lastFocusedElement = null;
}
function focusFirstIn(container) {
  const el = container?.querySelector('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
  el?.focus();
}
function syncBodyScrollLock() {
  const anyOpen = document.querySelector('.modal-wrapper.open, .cart-drawer.open');
  document.body.classList.toggle('modal-open', Boolean(anyOpen));
}

// --------------------------------------------------------------------------
// إدارة التخزين المحلي والتحقق الأمني من سلامة البيانات (Tamper-Proof Storage)
// --------------------------------------------------------------------------
function loadState() {
  // كل مفتاح تخزين لوحده: بيانات فاسدة في مفتاح ما تمسحش السلة أو المفضلة السليمة
  try {
    const storedCart = localStorage.getItem(STORAGE_CART_KEY);
    if (storedCart) {
      const parsed = JSON.parse(storedCart);
      if (Array.isArray(parsed)) {
        // حماية تامة ضد التلاعب بالأسعار أو المنتجات من خلال فحص المنتجات الأصلية فقط
        cart = parsed.slice(0, 100).map(item => {
          if (!item || !item.productId) return null;
          const product = BORSSA_PRODUCTS.find(p => p.id === item.productId);
          if (!product) return null; // استبعاد أي منتج غير حقيقي تم حقنه

          const qty = Math.max(1, Math.min(99, Math.floor(Number(item.quantity) || 1)));
          const sizes = Array.isArray(product.sizes) ? product.sizes : [];
          const colors = Array.isArray(product.colors) ? product.colors : [];
          const validSize = sizes.includes(item.size) ? item.size : (sizes[0] || 'مقاس قياسي');
          const validColor = colors.includes(item.color) ? item.color : (colors[0] || 'اللون المعروض');

          return {
            productId: product.id,
            name: product.name,
            price: Number(product.price), // فرض السعر الأصلي دائماً لمنع التلاعب بالسعر
            image: safeImageUrl(product.image),
            size: validSize,
            color: validColor,
            quantity: qty
          };
        }).filter(Boolean);
        // دمج المكرر ومنع تضخم السلة من تخزين ملعوب فيه
        const merged = [];
        cart.forEach(item => {
          const found = merged.find(i => i.productId === item.productId && i.size === item.size && i.color === item.color);
          if (found) found.quantity = Math.min(99, found.quantity + item.quantity); else merged.push(item);
        });
        cart = merged.slice(0, 50);
      }
    }
  } catch (e) {
    console.warn('Security validation reset invalid cart state:', e);
    cart = [];
  }

  try {
    const storedWishlist = localStorage.getItem(STORAGE_WISHLIST_KEY);
    if (storedWishlist) {
      const parsed = JSON.parse(storedWishlist);
      if (Array.isArray(parsed)) {
        // التحقق من صحة المعرفات فقط
        wishlist = [...new Set(parsed.filter(id => typeof id === 'string' && BORSSA_PRODUCTS.some(p => p.id === id)))].slice(0, BORSSA_PRODUCTS.length);
      }
    }
  } catch (e) {
    console.warn('Security validation reset invalid wishlist state:', e);
    wishlist = [];
  }

  try {
    const storedRecent = localStorage.getItem(STORAGE_RECENTLY_VIEWED_KEY);
    if (storedRecent) {
      const parsed = JSON.parse(storedRecent);
      if (Array.isArray(parsed)) {
        recentlyViewed = [...new Set(parsed.filter(id => typeof id === 'string' && BORSSA_PRODUCTS.some(p => p.id === id)))].slice(0, RECENTLY_VIEWED_LIMIT);
      }
    }
  } catch (e) {
    console.warn('Security validation reset invalid recently-viewed state:', e);
    recentlyViewed = [];
  }
}

function saveCart() {
  try {
    localStorage.setItem(STORAGE_CART_KEY, JSON.stringify(cart));
  } catch (e) {
    console.warn('Error saving cart to storage:', e);
  }
  updateCartUI();
}

function saveWishlist() {
  try {
    localStorage.setItem(STORAGE_WISHLIST_KEY, JSON.stringify(wishlist));
  } catch (e) {
    console.warn('Error saving wishlist to storage:', e);
  }
  updateWishlistUI();
}

function saveRecentlyViewed() {
  try { localStorage.setItem(STORAGE_RECENTLY_VIEWED_KEY, JSON.stringify(recentlyViewed)); }
  catch (e) { console.warn('Error saving recently viewed:', e); }
  renderRecentlyViewed();
}

function recordRecentlyViewed(productId) {
  recentlyViewed = [productId, ...recentlyViewed.filter(id => id !== productId)].slice(0, RECENTLY_VIEWED_LIMIT);
  saveRecentlyViewed();
}

function clearRecentlyViewed() {
  recentlyViewed = [];
  saveRecentlyViewed();
  showToast('تم مسح سجل آخر ما شاهدته', 'info');
}

function renderRecentlyViewed() {
  const section = document.getElementById('recentlyViewedSection');
  const grid = document.getElementById('recentlyViewedGrid');
  if (!section || !grid) return;
  const items = recentlyViewed.map(id => BORSSA_PRODUCTS.find(p => p.id === id)).filter(Boolean);
  section.hidden = items.length === 0;
  grid.innerHTML = items.map(p => `
    <article class="recently-viewed-card">
      <button class="recently-viewed-img-btn" type="button" data-action="openQuickView" data-id="${sanitize(p.id)}" aria-label="عرض سريع: ${sanitize(p.name)}">
        <img src="${sanitize(safeImageUrl(p.image))}" alt="${sanitize(p.name)}" loading="lazy" decoding="async"
             data-fallback-img/>
      </button>
      <div class="recently-viewed-info">
        <h3>${sanitize(p.name)}</h3>
        <span class="current-price">${formatCurrency(p.price)}</span>
        <div class="recently-viewed-actions">
          <button class="btn-add-cart" type="button" data-action="quickAddToCart" data-id="${sanitize(p.id)}"><i class="fas fa-cart-plus" aria-hidden="true"></i> أضف للسلة</button>
          <button class="product-wishlist-btn recently-wishlist-btn ${wishlist.includes(p.id) ? 'active' : ''}" type="button"
                  data-action="toggleWishlist" data-id="${sanitize(p.id)}" aria-pressed="${wishlist.includes(p.id)}"
                  aria-label="${wishlist.includes(p.id) ? 'إزالة' : 'إضافة'} ${sanitize(p.name)} ${wishlist.includes(p.id) ? 'من' : 'إلى'} المفضلة">
            <i class="${wishlist.includes(p.id) ? 'fas' : 'far'} fa-heart" aria-hidden="true"></i>
          </button>
        </div>
      </div>
    </article>`).join('');
}

// --------------------------------------------------------------------------
// عرض المنتجات والفلترة والبحث (Catalog & Filters)
// --------------------------------------------------------------------------
// توحيد الحروف العربية عشان البحث يلاقي النتيجة مهما اتكتبت (ة/ه، ي/ى، أ/ا)
function normalizeArabicText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
    .trim();
}

function getFilteredProducts() {
  let list = [...BORSSA_PRODUCTS];

  // فلترة حسب القسم
  if (activeCategory !== 'all') {
    list = list.filter(p => p.category === activeCategory);
  }

  // فلترة حسب نطاق السعر
  if (priceRange === 'under-500') {
    list = list.filter(p => p.price < 500);
  } else if (priceRange === '500-1000') {
    list = list.filter(p => p.price >= 500 && p.price <= 1000);
  } else if (priceRange === '1000-2000') {
    list = list.filter(p => p.price > 1000 && p.price <= 2000);
  } else if (priceRange === 'over-2000') {
    list = list.filter(p => p.price > 2000);
  }

  // فلترة حسب البحث: الاسم والوصف والخامة والقسم والمقاسات والألوان
  const cleanSearch = normalizeArabicText(sanitizeInputText(searchQuery, 80));
  if (cleanSearch) {
    list = list.filter(p => {
      const haystack = normalizeArabicText([
        p.name, p.description, p.material, getCategoryName(p.category),
        ...(p.sizes || []), ...(p.colors || []), ...(p.features || [])
      ].join(' '));
      return cleanSearch.split(/\s+/).every(word => haystack.includes(word));
    });
  }

  // الترتيب
  if (sortBy === 'price-low') {
    list.sort((a, b) => a.price - b.price);
  } else if (sortBy === 'price-high') {
    list.sort((a, b) => b.price - a.price);
  } else if (sortBy === 'rating') {
    list.sort((a, b) => b.rating - a.rating);
  } else if (sortBy === 'discount') {
    list.sort((a, b) => productDiscount(b) - productDiscount(a));
  }

  return list;
}

function clearCatalogFilters() {
  activeCategory = 'all';
  searchQuery = '';
  sortBy = 'featured';
  priceRange = 'all';
  document.querySelectorAll('.category-tab').forEach(tab => {
    const isActive = tab.dataset.category === 'all';
    tab.classList.toggle('active', isActive);
    tab.setAttribute('aria-pressed', String(isActive));
  });
  const searchInput = document.getElementById('catalogSearchInput');
  if (searchInput) searchInput.value = '';
  const sortSelect = document.getElementById('catalogSortSelect');
  if (sortSelect) sortSelect.value = 'featured';
  const priceSelect = document.getElementById('catalogPriceSelect');
  if (priceSelect) priceSelect.value = 'all';
  renderProducts();
}

function renderProducts() {
  const container = document.getElementById('productsGrid');
  if (!container) return;

  const products = getFilteredProducts();

  const countEl = document.getElementById('catalogResultsCount');
  if (countEl) {
    countEl.textContent = products.length === BORSSA_PRODUCTS.length
      ? `عرض كل المنتجات (${products.length} منتج)`
      : `عرض ${products.length} من ${BORSSA_PRODUCTS.length} منتج`;
  }
  const clearBtn = document.getElementById('clearFiltersBtn');
  if (clearBtn) {
    clearBtn.hidden = !(activeCategory !== 'all' || searchQuery || priceRange !== 'all' || sortBy !== 'featured');
  }

  if (products.length === 0) {
    container.innerHTML = `
      <div class="no-products-found">
        <i class="fas fa-box-open"></i>
        <h3>لم يتم العثور على منتجات مطابقة للبحث</h3>
        <p>جرب البحث بكلمات أخرى أو تصفح باقي الأقسام</p>
        <button class="btn-clear-filters" type="button" data-action="clearCatalogFilters">
          <i class="fas fa-times"></i> مسح الفلاتر وعرض الكل
        </button>
      </div>
    `;
    return;
  }

  container.innerHTML = products.map(product => {
    const isWishlisted = wishlist.includes(product.id);
    const badgeHtml = product.badge ? `<span class="product-card-badge">${sanitize(product.badge)}</span>` : '';
    const discountPill = productDiscount(product) ? `<span class="save-pill">خصم ${productDiscount(product)}%</span>` : '';
    const oldPriceHtml = product.originalPrice ? `<span class="old-price">${formatCurrency(product.originalPrice)}</span>` : '';

    return `
      <div class="product-card" data-id="${sanitize(product.id)}">
        ${badgeHtml}
        <button class="product-wishlist-btn ${isWishlisted ? 'active' : ''}" 
                data-action="toggleWishlist" data-id="${sanitize(product.id)}" 
                title="${isWishlisted ? 'إزالة من المفضلة' : 'إضافة للمفضلة'}"
                type="button"
                aria-pressed="${isWishlisted}"
                aria-label="${isWishlisted ? 'إزالة' : 'إضافة'} ${sanitize(product.name)} ${isWishlisted ? 'من' : 'إلى'} المفضلة">
          <i class="${isWishlisted ? 'fas' : 'far'} fa-heart" aria-hidden="true"></i>
        </button>
        
        <div class="product-img-wrapper">
          <img src="${sanitize(safeImageUrl(product.image))}" alt="${sanitize(product.name)}" loading="lazy" decoding="async"
               data-fallback-img/>
          <div class="product-quick-view-overlay">
            <button class="quick-view-btn" type="button" data-action="openQuickView" data-id="${sanitize(product.id)}" aria-label="نظرة سريعة على ${sanitize(product.name)}"><i class="fas fa-eye" aria-hidden="true"></i> نظرة سريعة</button>
          </div>
        </div>

        <div class="product-content">
          <span class="product-cat-tag">${sanitize(getCategoryName(product.category))}</span>
          <h3 class="product-title"><button class="product-title-btn" type="button" data-action="openQuickView" data-id="${sanitize(product.id)}">${sanitize(product.name)}</button></h3>
          
          <div class="product-rating" role="img" aria-label="التقييم ${Math.max(0, Math.min(5, safeNumber(product.rating)))} من 5، ${Math.max(0, Math.floor(safeNumber(product.reviewsCount)))} تقييم">
            <span class="rating-stars" aria-hidden="true">
              ${renderStars(product.rating)}
            </span>
            <span class="rating-count">(${Math.max(0, Math.floor(safeNumber(product.reviewsCount)))} تقييم)</span>
          </div>

          <div class="product-price-row">
            <span class="current-price">${formatCurrency(product.price)}</span>
            ${oldPriceHtml}
            ${discountPill}
          </div>

          ${(product.sizes && product.sizes.length > 1) ? `
          <label class="card-size-label" for="cardSize-${sanitize(product.id)}">المقاس:</label>
          <select class="card-size-select" id="cardSize-${sanitize(product.id)}" aria-label="اختيار مقاس ${sanitize(product.name)}">
            ${product.sizes.map(size => `<option value="${sanitize(size)}">${sanitize(size)}</option>`).join('')}
          </select>` : ''}

          <div class="product-card-actions">
            <button class="btn-add-cart" type="button" data-action="quickAddToCart" data-id="${sanitize(product.id)}">
              <i class="fas fa-cart-plus"></i> أضف للسلة
            </button>
            <button class="btn-whatsapp-direct" type="button" data-action="orderViaWhatsApp" data-id="${sanitize(product.id)}" title="طلب مباشر عبر واتساب" aria-label="طلب ${sanitize(product.name)} عبر واتساب">
              <i class="fab fa-whatsapp"></i> اطلب واتساب
            </button>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

function getCategoryName(catId) {
  const cat = BORSSA_CATEGORIES.find(c => c.id === catId);
  return cat ? cat.name : 'مفروشات';
}

function renderStars(rating) {
  rating = Math.max(0, Math.min(5, safeNumber(rating)));
  let stars = '';
  const fullStars = Math.floor(rating);
  const hasHalf = rating % 1 >= 0.5;

  for (let i = 0; i < fullStars; i++) stars += '<i class="fas fa-star"></i>';
  if (hasHalf) stars += '<i class="fas fa-star-half-alt"></i>';
  const empty = 5 - fullStars - (hasHalf ? 1 : 0);
  for (let i = 0; i < empty; i++) stars += '<i class="far fa-star"></i>';

  return stars;
}

// --------------------------------------------------------------------------
// إدارة سلة التسوق المحمية (Secure Cart System)
// --------------------------------------------------------------------------
function quickAddToCart(productId) {
  const product = BORSSA_PRODUCTS.find(p => p.id === productId);
  if (!product) return;

  const sizeSelect = document.getElementById(`cardSize-${product.id}`);
  const chosenSize = (sizeSelect && sizeSelect.value) || (product.sizes && product.sizes.length > 0 ? product.sizes[0] : 'مقاس قياسي');
  const defaultColor = product.colors && product.colors.length > 0 ? product.colors[0] : 'اللون المعروض';

  addToCart(product.id, chosenSize, defaultColor, 1);
}

function addToCart(productId, size, color, quantity = 1) {
  const product = BORSSA_PRODUCTS.find(p => p.id === productId);
  if (!product) return;

  const safeQty = Math.max(1, Math.min(99, Math.floor(Number(quantity) || 1)));
  const safeSize = (Array.isArray(product.sizes) && product.sizes.includes(size)) ? size : ((product.sizes || [])[0] || 'مقاس قياسي');
  const safeColor = (Array.isArray(product.colors) && product.colors.includes(color)) ? color : ((product.colors || [])[0] || 'اللون المعروض');

  const existingIndex = cart.findIndex(item => 
    item.productId === productId && item.size === safeSize && item.color === safeColor
  );

  if (existingIndex > -1) {
    cart[existingIndex].quantity = Math.min(99, cart[existingIndex].quantity + safeQty);
  } else {
    cart.push({
      productId: product.id,
      name: product.name,
      price: Number(product.price), // ضمان السعر الحقيقي
      image: product.image,
      size: safeSize,
      color: safeColor,
      quantity: safeQty
    });
  }

  saveCart();
  showToast(`تمت إضافة "${product.name}" إلى السلة بنجاح!`, 'success');
  openCartDrawer();
}

function updateCartItemQuantity(index, delta) {
  if (index < 0 || index >= cart.length) return;
  cart[index].quantity = Math.max(0, Math.min(99, cart[index].quantity + delta));
  if (cart[index].quantity <= 0) {
    cart.splice(index, 1);
    showToast('تم حذف المنتج من السلة', 'info');
  }
  saveCart();
}

function removeCartItem(index) {
  if (index < 0 || index >= cart.length) return;
  const item = cart[index];
  cart.splice(index, 1);
  saveCart();
  showToast(`تمت إزالة "${item.name}" من السلة`, 'info');
}

function getCartSubtotal() {
  return cart.reduce((sum, item) => {
    const safePrice = cartItemPrice(item);
    const safeQty = Math.max(1, Math.min(99, Number(item.quantity) || 1));
    return sum + (safePrice * safeQty);
  }, 0);
}

function getCartTotalCount() {
  return cart.reduce((sum, item) => sum + Math.max(1, Math.min(99, Math.floor(Number(item.quantity) || 1))), 0);
}

function getCartDiscount() {
  if (!activeCoupon || !Object.prototype.hasOwnProperty.call(BORSSA_COUPONS, activeCoupon.code)) return 0;
  // إعادة قراءة قيمة الكوبون من المصدر دائمًا، لا من متغير قابل للتلاعب
  const coupon = BORSSA_COUPONS[activeCoupon.code];
  const subtotal = getCartSubtotal();
  if (coupon.discountPercent) {
    const percent = Math.max(0, Math.min(100, safeNumber(coupon.discountPercent)));
    return Math.floor((subtotal * percent) / 100);
  }
  if (coupon.fixedDiscount) {
    return Math.min(Math.max(0, safeNumber(coupon.fixedDiscount)), subtotal);
  }
  return 0;
}

function getSelectedShippingFee() {
  const subtotal = getCartSubtotal();
  if (subtotal >= STORE_CONFIG.freeShippingThreshold) {
    return 0; // شحن مجاني
  }
  const gov = BORSSA_GOVERNORATES.find(g => g.id === selectedGovernorate);
  return gov ? Math.max(0, safeNumber(gov.shippingFee, 35)) : 35;
}

function getCartFinalTotal() {
  const subtotal = getCartSubtotal();
  const discount = getCartDiscount();
  const shipping = getSelectedShippingFee();
  return Math.max(0, subtotal - discount + shipping);
}

function updateCartUI() {
  // عداد السلة في الهيدر
  const cartCounts = document.querySelectorAll('.cart-count-badge');
  const count = getCartTotalCount();
  cartCounts.forEach(el => el.textContent = count);

  // تحديث محتوى الدروار
  const drawerBody = document.getElementById('cartDrawerItems');
  const cartSubtotalEl = document.getElementById('cartDrawerSubtotal');
  const cartDiscountRow = document.getElementById('cartDrawerDiscountRow');
  const cartDiscountEl = document.getElementById('cartDrawerDiscount');
  const cartTotalEl = document.getElementById('cartDrawerTotal');
  const freeShippingProgress = document.getElementById('freeShippingProgress');
  const freeShippingText = document.getElementById('freeShippingText');

  const subtotal = getCartSubtotal();

  // تحديث شريط الشحن المجاني
  if (freeShippingProgress && freeShippingText) {
    const threshold = STORE_CONFIG.freeShippingThreshold;
    if (subtotal >= threshold) {
      freeShippingProgress.style.width = '100%';
      document.getElementById('freeShippingBar')?.setAttribute('aria-valuenow', '100');
      freeShippingText.innerHTML = '<i class="fas fa-check-circle u-s33"></i> مبروك! حصلت على <strong>شحن مجاني</strong> لكافة المحافظات!';
    } else {
      const remaining = threshold - subtotal;
      const percent = Math.min(100, (subtotal / threshold) * 100);
      freeShippingProgress.style.width = `${percent}%`;
      document.getElementById('freeShippingBar')?.setAttribute('aria-valuenow', String(Math.round(percent)));
      freeShippingText.innerHTML = `أضف بـ <strong>${formatCurrency(remaining)}</strong> للحصول على <strong>شحن مجاني!</strong>`;
    }
  }

  if (!drawerBody) return;

  if (cart.length === 0) {
    if (activeCoupon) {
      activeCoupon = null;
      const couponInput = document.getElementById('couponInput');
      if (couponInput) couponInput.value = '';
      const couponFeedback = document.getElementById('couponFeedback');
      if (couponFeedback) { couponFeedback.textContent = ''; couponFeedback.className = 'coupon-feedback'; }
    }
    drawerBody.innerHTML = `
      <div class="empty-cart-state">
        <i class="fas fa-shopping-basket"></i>
        <h3>سلة التسوق فارغة</h3>
        <p>استمتع بتشكيلة مفروشات بورصة الفاخرة وأضف لمسة جمال لمنزلك</p>
        <button class="btn btn-primary u-s34" type="button" data-action="shopNow">تسوق الآن</button>
      </div>
    `;
    const checkoutBtnEmpty = document.getElementById('cartCheckoutBtn');
    if (checkoutBtnEmpty) { checkoutBtnEmpty.disabled = true; checkoutBtnEmpty.classList.add('btn-disabled'); }
    if (cartSubtotalEl) cartSubtotalEl.textContent = formatCurrency(0);
    if (cartTotalEl) cartTotalEl.textContent = formatCurrency(0);
    if (cartDiscountRow) cartDiscountRow.style.display = 'none';
    return;
  }

  drawerBody.innerHTML = cart.map((item, index) => `
    <div class="cart-item-card">
      <img src="${sanitize(safeImageUrl(item.image))}" alt="${sanitize(item.name)}" class="cart-item-img" loading="lazy" decoding="async" data-fallback-img/>
      <div class="cart-item-details">
        <h4 class="cart-item-title">${sanitize(item.name)}</h4>
        <div class="cart-item-meta">${sanitize(item.size)} • ${sanitize(item.color)}</div>
        <div class="cart-item-unit">سعر القطعة: ${formatCurrency(cartItemPrice(item))}</div>
        <div class="cart-item-price-row">
          <span class="cart-item-price">${formatCurrency(cartItemPrice(item) * Math.max(1, Math.min(99, Math.floor(Number(item.quantity) || 1))))}</span>
          <div class="qty-control">
            <button class="qty-btn" type="button" data-action="updateCartItemQuantity" data-index="${index}" data-delta="-1" aria-label="تقليل">-</button>
            <span class="qty-val">${item.quantity}</span>
            <button class="qty-btn" type="button" data-action="updateCartItemQuantity" data-index="${index}" data-delta="1" aria-label="زيادة">+</button>
          </div>
        </div>
      </div>
      <button class="cart-item-remove-btn" type="button" data-action="removeCartItem" data-index="${index}" title="حذف" aria-label="حذف">
        <i class="fas fa-trash-alt"></i>
      </button>
    </div>
  `).join('');

  const checkoutBtn = document.getElementById('cartCheckoutBtn');
  if (checkoutBtn) { checkoutBtn.disabled = false; checkoutBtn.classList.remove('btn-disabled'); }
  if (cartSubtotalEl) cartSubtotalEl.textContent = formatCurrency(subtotal);

  const discount = getCartDiscount();
  if (discount > 0 && cartDiscountRow && cartDiscountEl) {
    cartDiscountRow.style.display = 'flex';
    cartDiscountEl.textContent = `- ${formatCurrency(discount)}`;
  } else if (cartDiscountRow) {
    cartDiscountRow.style.display = 'none';
  }

  if (cartTotalEl) cartTotalEl.textContent = formatCurrency(subtotal - discount);
}

function openCartDrawer() {
  const drawer = document.getElementById('cartDrawer');
  if (!drawer || drawer.classList.contains('open')) return;
  rememberFocus();
  drawer.classList.add('open');
  syncBodyScrollLock();
  focusFirstIn(drawer);
}

function closeCartDrawer() {
  const drawer = document.getElementById('cartDrawer');
  if (!drawer || !drawer.classList.contains('open')) return;
  drawer.classList.remove('open');
  syncBodyScrollLock();
  restoreFocus();
}

// --------------------------------------------------------------------------
// قائمة المفضلة (Wishlist System)
// --------------------------------------------------------------------------
function toggleWishlist(productId) {
  if (typeof productId !== 'string') return;
  const product = BORSSA_PRODUCTS.find(p => p.id === productId);
  if (!product) return;
  const index = wishlist.indexOf(productId);

  if (index > -1) {
    wishlist.splice(index, 1);
    showToast(`تمت إزالة "${product ? product.name : 'المنتج'}" من المفضلة`, 'info');
  } else {
    wishlist.push(productId);
    showToast(`تمت إضافة "${product ? product.name : 'المنتج'}" إلى المفضلة ❤️`, 'success');
  }

  saveWishlist();
  renderProducts();
  renderRecentlyViewed();
}

function updateWishlistUI() {
  const badges = document.querySelectorAll('.wishlist-count-badge');
  badges.forEach(b => b.textContent = wishlist.length);
}

function openWishlistModal() {
  const modal = document.getElementById('wishlistModal');
  const body = document.getElementById('wishlistModalBody');
  if (!modal || !body) return;
  rememberFocus();

  if (wishlist.length === 0) {
    body.innerHTML = `
      <div class="empty-cart-state">
        <i class="far fa-heart u-s35"></i>
        <h3>قائمة المفضلة فارغة</h3>
        <p>اضغط على أيقونة القلب على المنتجات لحفظها هنا والعودة إليها لاحقاً</p>
      </div>
    `;
  } else {
    const items = BORSSA_PRODUCTS.filter(p => wishlist.includes(p.id));
    body.innerHTML = `
      <div class="products-grid u-s36">
        ${items.map(p => `
          <div class="product-card">
            <div class="product-img-wrapper u-s37">
              <button class="recently-viewed-img-btn" type="button" data-action="wishlistQuickView" data-id="${sanitize(p.id)}" aria-label="عرض سريع: ${sanitize(p.name)}">
                <img src="${sanitize(safeImageUrl(p.image))}" alt="${sanitize(p.name)}" loading="lazy" decoding="async"/>
              </button>
            </div>
            <div class="product-content u-s38">
              <h4 class="product-title u-s39">${sanitize(p.name)}</h4>
              <div class="product-price-row u-s40">
                <span class="current-price u-s41">${formatCurrency(p.price)}</span>
              </div>
              <button class="btn-add-cart u-s42" type="button" data-action="wishlistAddToCart" data-id="${sanitize(p.id)}">
                <i class="fas fa-cart-plus"></i> أضف للسلة
              </button>
            </div>
          </div>
        `).join('')}
      </div>
    `;
  }

  modal.classList.add('open');
  syncBodyScrollLock();
  focusFirstIn(modal);
}

function closeWishlistModal() {
  const modal = document.getElementById('wishlistModal');
  if (!modal || !modal.classList.contains('open')) return;
  modal.classList.remove('open');
  syncBodyScrollLock();
  restoreFocus();
}

// --------------------------------------------------------------------------
// العرض السريع للمنتج (Quick View Modal)
// --------------------------------------------------------------------------
let quickViewSelectedSize = '';
let quickViewSelectedColor = '';
let quickViewQuantity = 1;
let currentQuickViewProduct = null;

function openQuickView(productId) {
  const product = BORSSA_PRODUCTS.find(p => p.id === productId);
  if (!product) return;

  currentQuickViewProduct = product;
  quickViewSelectedSize = product.sizes && product.sizes.length > 0 ? product.sizes[0] : 'مقاس قياسي';
  quickViewSelectedColor = product.colors && product.colors.length > 0 ? product.colors[0] : 'اللون المعروض';
  quickViewQuantity = 1;

  const modal = document.getElementById('quickViewModal');
  const body = document.getElementById('quickViewModalBody');
  if (!modal || !body) return;
  rememberFocus();
  recordRecentlyViewed(product.id);

  const discountPill = productDiscount(product) ? `<span class="save-pill">وفر ${productDiscount(product)}%</span>` : '';
  const oldPriceHtml = product.originalPrice ? `<span class="old-price">${formatCurrency(product.originalPrice)}</span>` : '';

  body.innerHTML = `
    <div class="quick-view-grid">
      <div class="quick-view-gallery">
        <img id="qvMainImage" src="${sanitize(safeImageUrl(product.image))}" alt="${sanitize(product.name)}" decoding="async" data-fallback-img/>
      </div>
      <div class="quick-view-details">
        <span class="product-cat-tag">${sanitize(getCategoryName(product.category))}</span>
        <h2>${sanitize(product.name)}</h2>
        
        <div class="product-rating u-s43">
          <span class="rating-stars">${renderStars(product.rating)}</span>
          <span class="rating-count">(${Math.max(0, Math.floor(safeNumber(product.reviewsCount)))} تقييم حقيقي من عملاء بورصة)</span>
        </div>

        <div class="product-price-row u-s44">
          <span class="current-price u-s45">${formatCurrency(product.price)}</span>
          ${oldPriceHtml}
          ${discountPill}
        </div>

        <p class="u-s46">
          ${sanitize(product.description)}
        </p>

        <div class="u-s47">
          <strong class="u-s48">
            <i class="fas fa-layer-group u-s5"></i> مواصفات الخامة:
          </strong>
          <span class="u-s49">${sanitize(product.material)}</span>
        </div>

        ${(product.features && product.features.length) ? `
        <ul class="quick-view-features">
          ${product.features.map(f => `<li><i class="fas fa-check-circle" aria-hidden="true"></i> ${sanitize(f)}</li>`).join('')}
        </ul>` : ''}

        <!-- اختيار المقاس -->
        <span class="selector-label" id="qvSizeLabel">المقاس المطلوب:</span>
        <div class="options-pills" id="qvSizesContainer" role="group" aria-labelledby="qvSizeLabel">
          ${(product.sizes || []).map((size, idx) => `
            <button class="option-pill ${idx === 0 ? 'selected' : ''}" type="button" aria-pressed="${idx === 0}" data-action="selectQuickViewOption" data-option-type="size" data-value="${sanitize(size)}">
              ${sanitize(size)}
            </button>
          `).join('')}
        </div>

        <!-- اختيار اللون -->
        <span class="selector-label" id="qvColorLabel">اللون المفضل:</span>
        <div class="options-pills" id="qvColorsContainer" role="group" aria-labelledby="qvColorLabel">
          ${(product.colors || []).map((color, idx) => `
            <button class="option-pill ${idx === 0 ? 'selected' : ''}" type="button" aria-pressed="${idx === 0}" data-action="selectQuickViewOption" data-option-type="color" data-value="${sanitize(color)}">
              ${sanitize(color)}
            </button>
          `).join('')}
        </div>

        <!-- الكمية وزر الإضافة -->
        <div class="u-s50">
          <div class="qty-control u-s51">
            <button class="qty-btn" type="button" data-action="changeQuickViewQty" data-delta="-1" aria-label="تقليل">-</button>
            <span class="qty-val u-s52" id="qvQtyDisplay">1</span>
            <button class="qty-btn" type="button" data-action="changeQuickViewQty" data-delta="1" aria-label="زيادة">+</button>
          </div>

          <button class="btn btn-primary u-s7" type="button" data-action="addQuickViewToCart">
            <i class="fas fa-cart-plus"></i> إضافة إلى السلة
          </button>

          <button class="btn u-s53" type="button" data-action="orderProductViaWhatsAppNow">
            <i class="fab fa-whatsapp" aria-hidden="true"></i> طلب فوري
          </button>

          <button class="btn quick-view-wishlist-btn ${wishlist.includes(product.id) ? 'active' : ''}" type="button"
                  aria-pressed="${wishlist.includes(product.id)}"
                  aria-label="${wishlist.includes(product.id) ? 'إزالة' : 'إضافة'} ${sanitize(product.name)} ${wishlist.includes(product.id) ? 'من' : 'إلى'} المفضلة"
                  data-action="qvToggleWishlist" data-id="${sanitize(product.id)}">
            <i class="${wishlist.includes(product.id) ? 'fas' : 'far'} fa-heart" aria-hidden="true"></i> المفضلة
          </button>
        </div>
      </div>
    </div>
  `;

  modal.classList.add('open');
  syncBodyScrollLock();
  focusFirstIn(modal);
}

function openQuickViewRefreshWishlist(button) {
  if (!currentQuickViewProduct) return;
  const active = wishlist.includes(currentQuickViewProduct.id);
  button.classList.toggle('active', active);
  button.setAttribute('aria-pressed', String(active));
  button.innerHTML = `<i class="${active ? 'fas' : 'far'} fa-heart" aria-hidden="true"></i> المفضلة`;
}

function closeQuickView() {
  const modal = document.getElementById('quickViewModal');
  if (!modal || !modal.classList.contains('open')) return;
  modal.classList.remove('open');
  syncBodyScrollLock();
  currentQuickViewProduct = null;
  restoreFocus();
}

function selectQuickViewOption(type, value, element) {
  if (type === 'size') {
    quickViewSelectedSize = value;
    document.querySelectorAll('#qvSizesContainer .option-pill').forEach(el => { el.classList.remove('selected'); el.setAttribute('aria-pressed', 'false'); });
  } else if (type === 'color') {
    quickViewSelectedColor = value;
    document.querySelectorAll('#qvColorsContainer .option-pill').forEach(el => { el.classList.remove('selected'); el.setAttribute('aria-pressed', 'false'); });
  }
  element.classList.add('selected');
  element.setAttribute('aria-pressed', 'true');
}

function changeQuickViewQty(delta) {
  quickViewQuantity = Math.max(1, Math.min(99, quickViewQuantity + delta));
  const display = document.getElementById('qvQtyDisplay');
  if (display) display.textContent = quickViewQuantity;
}

function addQuickViewToCart() {
  if (!currentQuickViewProduct) return;
  addToCart(currentQuickViewProduct.id, quickViewSelectedSize, quickViewSelectedColor, quickViewQuantity);
  closeQuickView();
}

function orderProductViaWhatsAppNow() {
  if (!currentQuickViewProduct) return;
  const msg = `مرحباً بورصة للمفروشات، أود الاستفسار وطلب منتج:\n*${currentQuickViewProduct.name}*\n• المقاس: ${quickViewSelectedSize}\n• اللون: ${quickViewSelectedColor}\n• الكمية: ${quickViewQuantity}\n• السعر: ${formatCurrency(currentQuickViewProduct.price * quickViewQuantity)}\n\nهل المنتج متوفر للشحن أو الاستلام من المعرض بمؤسسة الزكاة؟`;
  const url = whatsappUrl(msg);
  window.open(url, '_blank', 'noopener,noreferrer');
}

function orderViaWhatsApp(productId) {
  const product = BORSSA_PRODUCTS.find(p => p.id === productId);
  if (!product) return;
  const sizeSelect = document.getElementById(`cardSize-${product.id}`);
  const chosenSize = (sizeSelect && sizeSelect.value) || (product.sizes && product.sizes.length > 0 ? product.sizes[0] : '');
  const msg = `مرحباً بورصة للمفروشات، أريد طلب:\n*${product.name}*\n• المقاس: ${chosenSize}\n• السعر: ${formatCurrency(product.price)}\n\nبرجاء تأكيد التوافر والتفاصيل. شكراً لكم!`;
  const url = whatsappUrl(msg);
  window.open(url, '_blank', 'noopener,noreferrer');
}

// --------------------------------------------------------------------------
// نافذة إتمام الطلب والفاتورة المشفرة (Secure Checkout Flow)
// --------------------------------------------------------------------------
function openCheckoutModal() {
  if (cart.length === 0) {
    showToast('سلة التسوق فارغة! أضف منتجات أولاً', 'warning');
    return;
  }

  closeCartDrawer();
  const modal = document.getElementById('checkoutModal');
  if (!modal) return;

  // ملء المحافظات
  const govSelect = document.getElementById('checkoutGov');
  if (govSelect) {
    govSelect.innerHTML = BORSSA_GOVERNORATES.map(gov => `
      <option value="${sanitize(gov.id)}" ${gov.id === selectedGovernorate ? 'selected' : ''}>
        ${sanitize(gov.name)} (شحن: ${safeNumber(gov.shippingFee) === 0 ? 'مجاناً' : safeNumber(gov.shippingFee) + ' ج'} • مدة: ${sanitize(gov.time)})
      </option>
    `).join('');
  }

  updateCheckoutSummary();
  rememberFocus();
  modal.classList.add('open');
  syncBodyScrollLock();
  focusFirstIn(modal);
}

function closeCheckoutModal() {
  const modal = document.getElementById('checkoutModal');
  if (!modal || !modal.classList.contains('open')) return;
  modal.classList.remove('open');
  syncBodyScrollLock();
  restoreFocus();
}

function updateCheckoutSummary() {
  const subtotal = getCartSubtotal();
  const discount = getCartDiscount();
  const shipping = getSelectedShippingFee();
  const finalTotal = getCartFinalTotal();

  const subtotalEl = document.getElementById('checkoutSubtotal');
  const discountEl = document.getElementById('checkoutDiscount');
  const shippingEl = document.getElementById('checkoutShipping');
  const totalEl = document.getElementById('checkoutFinalTotal');
  const itemsContainer = document.getElementById('checkoutItemsList');

  if (itemsContainer) {
    itemsContainer.innerHTML = cart.map(item => `
      <div class="u-s54">
        <span>${sanitize(item.name)} (${sanitize(item.size)}) × ${item.quantity}</span>
        <strong>${formatCurrency(cartItemPrice(item) * Math.max(1, Math.min(99, Math.floor(Number(item.quantity) || 1))))}</strong>
      </div>
    `).join('');
  }

  if (subtotalEl) subtotalEl.textContent = formatCurrency(subtotal);
  if (discountEl) discountEl.textContent = discount > 0 ? `- ${formatCurrency(discount)}` : '0 جنيه';
  if (shippingEl) shippingEl.textContent = shipping === 0 ? 'مجاناً (عرض الشحن المجاني)' : formatCurrency(shipping);
  if (totalEl) totalEl.textContent = formatCurrency(finalTotal);
}

function selectPaymentMethod(method, element) {
  if (!['cash', 'instapay', 'card'].includes(method) || !element) return;
  selectedPaymentMethod = method;
  document.querySelectorAll('.payment-select-card').forEach(c => { c.classList.remove('selected'); c.setAttribute('aria-checked', 'false'); });
  element.classList.add('selected');
  element.setAttribute('aria-checked', 'true');

  const infoBox = document.getElementById('paymentDetailsInfo');
  if (!infoBox) return;

  if (method === 'cash') {
    infoBox.innerHTML = `
      <i class="fas fa-hand-holding-usd u-s5"></i>
      <strong>الدفع عند الاستلام مع المعاينة:</strong> يمكنك فتح الشحنة ومعاينة جودة وخامات المفروشات قبل تسليم المبلغ للمندوب.
    `;
  } else if (method === 'instapay') {
    infoBox.innerHTML = `
      <i class="fas fa-mobile-alt u-s5"></i>
      <strong>الدفع عبر إنستاباي / فودافون كاش:</strong>
      <div class="u-s55">رقم المحفظة / إنستاباي: <strong class="u-s4">${sanitize(STORE_CONFIG.phone)}</strong> (باسم بورصة للمفروشات). يرجى إرسال صورة إيصال التحويل عبر واتساب فور تأكيد الطلب.</div>
    `;
  } else {
    infoBox.innerHTML = `
      <i class="fas fa-credit-card u-s5"></i>
      <strong>الدفع بالفيزا / فوري:</strong> سيتم تزويدك برابط دفع إلكتروني آمن أو كود فوري عبر الواتساب فور استلام طلبك.
    `;
  }
}

function submitCheckoutOrder() {
  if (isCheckoutSubmitting) return;
  if (cart.length === 0) {
    showToast('سلة التسوق فارغة! أضف منتجات أولاً', 'warning');
    closeCheckoutModal();
    return;
  }

  const nameField = document.getElementById('checkoutName');
  const phoneField = document.getElementById('checkoutPhone');
  const addressField = document.getElementById('checkoutAddress');
  const notesField = document.getElementById('checkoutNotes');

  const name = sanitizeInputText(nameField?.value, 80);
  const phone = sanitizeInputText(phoneField?.value, 20);
  const address = sanitizeInputText(addressField?.value, 200);
  const notes = sanitizeInputText(notesField?.value, 250);

  setFieldError(nameField, ''); setFieldError(phoneField, ''); setFieldError(addressField, '');
  if (!name || name.length < 3) {
    setFieldError(nameField, 'اكتب اسمك الكامل (3 حروف على الأقل).');
    showToast('يرجى كتابة اسمك الكامل', 'warning');
    nameField?.focus();
    return;
  }

  // التحقق الأمني الصارم من رقم الهاتف المصري
  const phoneRegex = /^(010|011|012|015)[0-9]{8}$/;
  const cleanPhone = normalizeEgyptianPhone(phone);
  if (!phoneRegex.test(cleanPhone)) {
    setFieldError(phoneField, 'رقم الهاتف لازم يكون 11 رقم ويبدأ بـ 010 أو 011 أو 012 أو 015.');
    showToast('يرجى إدخال رقم هاتف مصري صحيح (11 رقم يبدأ بـ 010 أو 011 أو 012 أو 015)', 'warning');
    phoneField?.focus();
    return;
  }

  if (!address || address.length < 5) {
    setFieldError(addressField, 'اكتب العنوان بالتفصيل: المنطقة والشارع ورقم العمارة.');
    showToast('يرجى إدخال العنوان التفصيلي لتسهيل التوصيل', 'warning');
    addressField?.focus();
    return;
  }

  isCheckoutSubmitting = true;

  const orderId = 'BRS-' + String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
  const gov = BORSSA_GOVERNORATES.find(g => g.id === selectedGovernorate);
  const govName = gov ? gov.name : selectedGovernorate;
  const shippingFee = getSelectedShippingFee();
  const subtotal = getCartSubtotal();
  const discount = getCartDiscount();
  const finalTotal = getCartFinalTotal();

  const paymentNames = {
    cash: 'الدفع عند الاستلام مع المعاينة',
    instapay: 'إنستاباي / فودافون كاش',
    card: 'فيزا / ماستركارد / فوري'
  };

  const itemsText = cart.map((item, idx) => 
    `${idx + 1}. *${item.name}*\n   - المقاس: ${item.size}\n   - اللون: ${item.color}\n   - الكمية: ${item.quantity}\n   - السعر: ${formatCurrency(cartItemPrice(item) * Math.max(1, Math.min(99, Math.floor(Number(item.quantity) || 1))))}`
  ).join('\n\n');

  const now = new Date().toLocaleString('ar-EG', {
    dateStyle: 'medium',
    timeStyle: 'short'
  });

  const whatsappMessage = `*طلب شراء جديد من متجر بورصة للمفروشات* 🛍️✨
━━━━━━━━━━━━━━━━━━━━━━
📋 *رقم الفاتورة:* \`${orderId}\`
📅 *التاريخ:* ${now}
━━━━━━━━━━━━━━━━━━━━━━

👤 *بيانات العميل:*
• *الاسم:* ${name}
• *الهاتف:* ${cleanPhone}
• *المحافظة:* ${govName}
• *العنوان:* ${address}
• *ملاحظات العميل:* ${notes || 'لا توجد'}

🛒 *المنتجات المطلوبة:*
${itemsText}

━━━━━━━━━━━━━━━━━━━━━━
💰 *إجمالي المنتجات:* ${formatCurrency(subtotal)}
${discount > 0 ? `🏷️ *الخصم (${activeCoupon ? activeCoupon.code : ''}):* - ${formatCurrency(discount)}\n` : ''}🚚 *تكلفة الشحن:* ${shippingFee === 0 ? 'شحن مجاني 🎁' : formatCurrency(shippingFee)}
💵 *المبلغ الإجمالي المستحق:* *${formatCurrency(finalTotal)}*
💳 *طريقة الدفع:* ${paymentNames[selectedPaymentMethod] || selectedPaymentMethod}
━━━━━━━━━━━━━━━━━━━━━━

📍 *معرض بورصة للمفروشات:*
محور مؤسسة الزكاة - المرج - القاهرة
(بجوار محطة عبد الله الرفاعي)`;

  // فتح واتساب فورًا داخل ضغطة المستخدم حتى لا يحظره المتصفح كنافذة منبثقة
  const opened = window.open(whatsappUrl(whatsappMessage), '_blank', 'noopener,noreferrer');
  if (!opened) {
    isCheckoutSubmitting = false;
    showToast('المتصفح حظر فتح واتساب. اسمح بالنوافذ المنبثقة وحاول تاني، سلتك محفوظة.', 'error');
    return;
  }
  showToast('جاري فتح واتساب لتأكيد طلبك وفاتورتك...', 'success');
  cart = [];
  saveCart();
  closeCheckoutModal();
  isCheckoutSubmitting = false;
}

// --------------------------------------------------------------------------
// كوبونات الخصم الآمنة (Coupon Validation)
// --------------------------------------------------------------------------
function applyCouponCode() {
  const input = document.getElementById('couponInput');
  const rawCode = (input?.value || '').trim().toUpperCase();
  const code = sanitizeInputText(rawCode, 20);

  const feedback = document.getElementById('couponFeedback');
  if (!code) {
    if (feedback) { feedback.textContent = 'اكتب كود الخصم أولاً.'; feedback.className = 'coupon-feedback error'; }
    showToast('يرجى كتابة كود الخصم أولاً', 'warning');
    input?.focus();
    return;
  }

  if (Object.prototype.hasOwnProperty.call(BORSSA_COUPONS, code)) {
    activeCoupon = {
      code: code,
      ...BORSSA_COUPONS[code]
    };
    if (feedback) { feedback.textContent = `تم تفعيل الكوبون: ${activeCoupon.description}`; feedback.className = 'coupon-feedback success'; }
    showToast(`تم تفعيل كوبون الخصم: ${activeCoupon.description}`, 'success');
    updateCartUI();
  } else {
    if (feedback) { feedback.textContent = 'كود الخصم غير صحيح أو منتهي الصلاحية.'; feedback.className = 'coupon-feedback error'; }
    showToast('كود الخصم غير صحيح أو منتهي الصلاحية', 'error');
  }
}

// --------------------------------------------------------------------------
// العداد التنازلي للعروض (Flash Deals Countdown)
// --------------------------------------------------------------------------
function initCountdownTimer() {
  const KEY = 'borssa_offer_ends_v1';
  let target = 0;
  try { target = Number(localStorage.getItem(KEY)) || 0; } catch (e) { target = 0; }
  if (!target || target <= Date.now()) {
    target = Date.now() + 48 * 60 * 60 * 1000;
    try { localStorage.setItem(KEY, String(target)); } catch (e) { /* تجاهل */ }
  }

  function update() {
    let diff = target - Date.now();
    if (diff <= 0) {
      target = Date.now() + 48 * 60 * 60 * 1000;
      try { localStorage.setItem(KEY, String(target)); } catch (e) { /* تجاهل */ }
      diff = target - Date.now();
    }

    const hours = Math.floor(diff / (1000 * 60 * 60));
    const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
    const seconds = Math.floor((diff % (1000 * 60)) / 1000);

    const hEl = document.getElementById('timerHours');
    const mEl = document.getElementById('timerMinutes');
    const sEl = document.getElementById('timerSeconds');

    if (hEl) hEl.textContent = String(hours).padStart(2, '0');
    if (mEl) mEl.textContent = String(minutes).padStart(2, '0');
    if (sEl) sEl.textContent = String(seconds).padStart(2, '0');
  }

  update();
  setInterval(update, 1000);
}

// --------------------------------------------------------------------------
// الأسئلة الشائعة (FAQ Accordion)
// --------------------------------------------------------------------------
function initFaqAccordion() {
  document.querySelectorAll('.faq-question').forEach(button => {
    button.addEventListener('click', () => {
      const faqItem = button.parentElement;
      const isActive = faqItem.classList.contains('active');

      document.querySelectorAll('.faq-item').forEach(item => {
        item.classList.remove('active');
        item.querySelector('.faq-question')?.setAttribute('aria-expanded', 'false');
      });

      if (!isActive) {
        faqItem.classList.add('active');
        button.setAttribute('aria-expanded', 'true');
      }
    });
  });
}

// --------------------------------------------------------------------------
// زر الصعود لأعلى والقائمة المتنقلة
// --------------------------------------------------------------------------
function initScrollAndNav() {
  const topBtn = document.getElementById('backToTopBtn');
  const headerEl = document.querySelector('header');
  window.addEventListener('scroll', () => {
    headerEl?.classList.toggle('header-scrolled', window.scrollY > 10);
    if (window.scrollY > 400) {
      topBtn?.classList.add('show');
    } else {
      topBtn?.classList.remove('show');
    }
  });

  const mobileToggle = document.getElementById('mobileToggle');
  const navMenu = document.getElementById('navMenu');

  mobileToggle?.addEventListener('click', () => {
    const isOpen = navMenu?.classList.toggle('open');
    mobileToggle.setAttribute('aria-expanded', String(Boolean(isOpen)));
    mobileToggle.setAttribute('aria-label', isOpen ? 'إغلاق القائمة' : 'فتح القائمة');
  });

  document.querySelectorAll('nav a').forEach(link => {
    link.addEventListener('click', () => {
      navMenu?.classList.remove('open');
      mobileToggle?.setAttribute('aria-expanded', 'false');
    });
  });
}

// --------------------------------------------------------------------------
// نموذج تواصل معنا (Contact Form with Anti-Spam Lock)
// --------------------------------------------------------------------------
function handleContactFormSubmit(event) {
  event.preventDefault();
  if (isContactSubmitting) return;

  const nameField = document.getElementById('contactName');
  const phoneField = document.getElementById('contactPhone');
  const msgField = document.getElementById('contactMessage');
  const name = sanitizeInputText(nameField?.value, 80);
  const phone = sanitizeInputText(phoneField?.value, 20);
  const msg = sanitizeInputText(msgField?.value, 300);
  setFieldError(nameField, ''); setFieldError(phoneField, ''); setFieldError(msgField, '');

  if (!name || name.length < 3) {
    setFieldError(nameField, 'اكتب اسمك الكامل.');
    nameField?.focus();
    return;
  }
  if (!/^(010|011|012|015)[0-9]{8}$/.test(normalizeEgyptianPhone(phone))) {
    setFieldError(phoneField, 'رقم الهاتف لازم يكون 11 رقم ويبدأ بـ 010 أو 011 أو 012 أو 015.');
    phoneField?.focus();
    return;
  }
  if (!msg || msg.length < 5) {
    setFieldError(msgField, 'اكتب تفاصيل استفسارك.');
    msgField?.focus();
    return;
  }

  isContactSubmitting = true;

  const message = `*استفسار جديد من موقع بورصة للمفروشات*\n\n👤 *الاسم:* ${name}\n📱 *الهاتف:* ${normalizeEgyptianPhone(phone)}\n💬 *الرسالة:* ${msg}`;
  const url = whatsappUrl(message);

  window.open(url, '_blank', 'noopener,noreferrer');
  showToast('جاري تحويلك إلى واتساب لإرسال رسالتك مباشرة...', 'success');
  document.getElementById('contactForm')?.reset();

  setTimeout(() => {
    isContactSubmitting = false;
  }, 2000);
}


// --------------------------------------------------------------------------
// أحداث مفوّضة (بديل onclick/onerror inline عشان CSP من غير 'unsafe-inline')
// --------------------------------------------------------------------------
document.addEventListener('click', (event) => {
  const el = event.target.closest('[data-action]');
  if (!el) return;
  const id = el.dataset.id;
  switch (el.dataset.action) {
    case 'openWishlistModal': openWishlistModal(); break;
    case 'openCartDrawer': openCartDrawer(); break;
    case 'closeCartDrawer': closeCartDrawer(); break;
    case 'closeCheckoutModal': closeCheckoutModal(); break;
    case 'closeQuickView': closeQuickView(); break;
    case 'closeWishlistModal': closeWishlistModal(); break;
    case 'applyCouponCode': applyCouponCode(); break;
    case 'openCheckoutModal': openCheckoutModal(); break;
    case 'submitCheckoutOrder': submitCheckoutOrder(); break;
    case 'quickAddToCart': quickAddToCart(id); break;
    case 'openQuickView': openQuickView(id); break;
    case 'toggleWishlist': toggleWishlist(id); break;
    case 'orderViaWhatsApp': orderViaWhatsApp(id); break;
    case 'clearCatalogFilters': clearCatalogFilters(); break;
    case 'selectPaymentMethod': selectPaymentMethod(el.dataset.value, el); break;
    case 'scrollTop': window.scrollTo({ top: 0, behavior: 'smooth' }); break;
    case 'shopNow': closeCartDrawer(); location.href = '#catalog'; break;
    case 'updateCartItemQuantity': updateCartItemQuantity(Number(el.dataset.index), Number(el.dataset.delta)); break;
    case 'removeCartItem': removeCartItem(Number(el.dataset.index)); break;
    case 'wishlistQuickView': closeWishlistModal(); openQuickView(id); break;
    case 'wishlistAddToCart': closeWishlistModal(); quickAddToCart(id); break;
    case 'selectQuickViewOption': selectQuickViewOption(el.dataset.optionType, el.dataset.value, el); break;
    case 'changeQuickViewQty': changeQuickViewQty(Number(el.dataset.delta)); break;
    case 'addQuickViewToCart': addQuickViewToCart(); break;
    case 'orderProductViaWhatsAppNow': orderProductViaWhatsAppNow(); break;
    case 'qvToggleWishlist': toggleWishlist(id); openQuickViewRefreshWishlist(el); break;
  }
});
// صورة بديلة عند فشل التحميل (error لا ينتشر، فبنلتقطه في مرحلة الالتقاط)
document.addEventListener('error', (event) => {
  const img = event.target;
  if (img && img.tagName === 'IMG' && img.hasAttribute('data-fallback-img') && !img.dataset.fallbackApplied) {
    img.dataset.fallbackApplied = '1';
    img.src = FALLBACK_IMAGE;
  }
}, true);

// --------------------------------------------------------------------------
// تهيئة المتجر عند التحميل (Initialization)
// --------------------------------------------------------------------------
document.addEventListener('DOMContentLoaded', () => {
  loadState();
  renderProducts();
  renderRecentlyViewed();
  updateCartUI();
  updateWishlistUI();
  initCountdownTimer();
  initFaqAccordion();
  initScrollAndNav();

  // أحداث التبويبات والبحث والترتيب
  document.querySelectorAll('.category-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.category-tab').forEach(t => { t.classList.remove('active'); t.setAttribute('aria-pressed', 'false'); });
      tab.classList.add('active');
      tab.setAttribute('aria-pressed', 'true');
      activeCategory = tab.dataset.category || 'all';
      renderProducts();
    });
  });

  const searchInput = document.getElementById('catalogSearchInput');
  let searchDebounce = null;
  searchInput?.addEventListener('input', (e) => {
    clearTimeout(searchDebounce);
    const value = e.target.value;
    searchDebounce = setTimeout(() => { searchQuery = value; renderProducts(); }, 120);
  });

  document.getElementById('couponInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); applyCouponCode(); }
  });

  document.querySelectorAll('.payment-select-card').forEach(card => {
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); card.click(); }
    });
  });

  ['checkoutName','checkoutPhone','checkoutAddress','contactName','contactPhone','contactMessage']
    .forEach(id => clearFieldErrorOnInput(document.getElementById(id)));

  // تفعيل رابط القسم الحالي في القائمة أثناء التمرير
  const navLinks = document.querySelectorAll('nav a[href^="#"]');
  if ('IntersectionObserver' in window && navLinks.length) {
    const observer = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        navLinks.forEach(link => link.classList.toggle('active', link.getAttribute('href') === '#' + entry.target.id));
      });
    }, { rootMargin: '-40% 0px -55% 0px' });
    navLinks.forEach(link => {
      const section = document.querySelector(link.getAttribute('href'));
      if (section) observer.observe(section);
    });
  }

  const sortSelect = document.getElementById('catalogSortSelect');
  sortSelect?.addEventListener('change', (e) => {
    sortBy = e.target.value;
    renderProducts();
  });

  const priceSelect = document.getElementById('catalogPriceSelect');
  priceSelect?.addEventListener('change', (e) => {
    priceRange = e.target.value;
    renderProducts();
  });

  document.getElementById('clearFiltersBtn')?.addEventListener('click', clearCatalogFilters);
  document.getElementById('clearRecentlyViewedBtn')?.addEventListener('click', clearRecentlyViewed);

  // إغلاق النوافذ بزر Escape أو الضغط على الخلفية
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    closeQuickView();
    closeWishlistModal();
    closeCheckoutModal();
    closeCartDrawer();
  });
  document.querySelectorAll('.modal-wrapper').forEach(modal => {
    modal.addEventListener('click', (e) => {
      if (e.target !== modal) return;
      if (modal.id === 'quickViewModal') closeQuickView();
      else if (modal.id === 'wishlistModal') closeWishlistModal();
      else if (modal.id === 'checkoutModal') closeCheckoutModal();
    });
  });

  const govSelect = document.getElementById('checkoutGov');
  govSelect?.addEventListener('change', (e) => {
    selectedGovernorate = e.target.value;
    updateCheckoutSummary();
  });

  const contactForm = document.getElementById('contactForm');
  contactForm?.addEventListener('submit', handleContactFormSubmit);

  console.debug('Borssa El Mafroshat Security-Hardened Controller Active');
});
