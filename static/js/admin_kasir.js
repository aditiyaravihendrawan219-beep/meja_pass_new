(() => {
  const PARKIRAN_STORAGE_KEY = "mejapass_parkiran_display_v1";

  const state = {
    activeTab: "orders",
    orderFilter: "all",
    orderSearch: "",
    menuCategory: "Semua",
    menuSearch: "",
    orders: [],
    selectedOrderId: null,
    menus: [],
    tables: [],
    settings: {
      store_name: "MEJAPASS Kedai Utama",
      wa_footer: "Terima kasih telah berkunjung ke MEJAPASS!",
      receipt_note: "Terima kasih telah berkunjung ke MEJAPASS!",
      force_takeaway: 0,
    },
    parkiran: {
      mode: "green",
      canDineIn: true,
      welcomeText: "BISA MAKAN DI TEMPAT",
      parkingStatus: "Longgar",
      parkingSlots: 18,
      announcement: "Silakan masuk & scan QR di meja kosong.",
    },
    activeTableModalNo: null,
    webcamStream: null,
    matchedScanOrder: null,
  };

  function formatRp(num) {
    return "Rp " + Number(num || 0).toLocaleString("id-ID");
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function showToast(message, type = "info") {
    const container = document.getElementById("toast-container");
    if (!container) return;
    const toneMap = {
      success: "border-emerald-300 bg-emerald-900 text-white",
      error: "border-red-300 bg-red-900 text-white",
      info: "border-slate-700 bg-slate-900 text-white",
    };
    const toast = document.createElement("div");
    toast.className = `fade-in pointer-events-auto rounded-2xl border px-4 py-3 text-xs font-bold shadow-xl ${toneMap[type] || toneMap.info}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 3400);
  }

  async function apiRequest(url, options = {}) {
    const res = await fetch(url, {
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
      ...options,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) {
      throw new Error(data.error || `Request gagal (${res.status})`);
    }
    return data;
  }

  function persistParkiranToStorage() {
    try {
      localStorage.setItem(
        PARKIRAN_STORAGE_KEY,
        JSON.stringify({
          mode: state.parkiran.mode,
          welcomeText: state.parkiran.welcomeText,
          parkiranStatus: state.parkiran.parkingStatus,
          parkiranSlots: state.parkiran.parkingSlots,
          announcement: state.parkiran.announcement,
          updatedAt: Date.now(),
        })
      );
    } catch (_) {}
  }

  function stopWebcam() {
    if (state.webcamStream) {
      state.webcamStream.getTracks().forEach((t) => t.stop());
      state.webcamStream = null;
    }
    document.getElementById("scan-nota-video")?.classList.add("hidden");
    document.getElementById("btn-capture-webcam")?.classList.add("hidden");
  }

  function switchWorkspaceTab(tabName) {
    state.activeTab = tabName;
    document.querySelectorAll(".ws-tab").forEach((btn) => {
      const isActive = btn.dataset.workspaceTab === tabName;
      btn.className = isActive
        ? "ws-tab rounded-lg bg-[#7a0a0a] px-3.5 py-2 text-xs font-extrabold text-white shadow-xs transition cursor-pointer"
        : "ws-tab rounded-lg px-3.5 py-2 text-xs font-extrabold text-slate-700 hover:bg-white/70 transition cursor-pointer";
    });

    document.querySelectorAll(".ws-panel").forEach((panel) => {
      panel.classList.toggle("hidden", panel.id !== `panel-${tabName}`);
    });

    if (tabName !== "scan-nota") {
      stopWebcam();
    }
  }
  window.switchWorkspaceTab = switchWorkspaceTab;

  function dedupeMenus(rawMenus) {
    const list = Array.isArray(rawMenus) ? rawMenus : [];
    const seenIds = new Set();
    const seenSignatures = new Set();

    return list.filter((m) => {
      const menuId = Number(m?.id);
      const signature = [
        String(m?.name || "").trim().toLowerCase(),
        String(m?.category || "").trim().toLowerCase(),
        Number(m?.price || 0),
      ].join("|");

      if (Number.isFinite(menuId) && seenIds.has(menuId)) return false;
      if (seenSignatures.has(signature)) return false;

      if (Number.isFinite(menuId)) seenIds.add(menuId);
      seenSignatures.add(signature);
      return true;
    });
  }

  async function loadAllDashboardData() {
    try {
      const [ordersRes, menusRes, tablesRes, gateRes, settingsRes] = await Promise.all([
        apiRequest("/api/orders"),
        apiRequest("/api/menus"),
        apiRequest("/api/tables"),
        apiRequest("/api/gate-status"),
        apiRequest("/api/settings"),
      ]);

      state.orders = ordersRes.orders || [];
      if (!state.selectedOrderId && state.orders.length > 0) {
        state.selectedOrderId = state.orders[0].id;
      } else if (
        state.selectedOrderId &&
        !state.orders.some((o) => Number(o.id) === Number(state.selectedOrderId))
      ) {
        state.selectedOrderId = state.orders[0]?.id || null;
      }

      state.menus = dedupeMenus(menusRes.menus);
      state.tables = tablesRes.tables || [];
      state.settings = { ...state.settings, ...(settingsRes.settings || {}) };

      const canDineIn = Boolean(gateRes.can_dine_in);
      state.parkiran.canDineIn = canDineIn;
      state.parkiran.mode = canDineIn ? "green" : "red";

      const subEl = document.getElementById("navbar-store-subtitle");
      const nameSpan = document.getElementById("dash-admin-name");
      const adminText = nameSpan ? nameSpan.textContent : "";
      if (subEl && nameSpan && state.settings.store_name) {
        subEl.innerHTML = `${escapeHtml(state.settings.store_name)} &bull; <span id="dash-admin-name" class="font-bold text-slate-800">${escapeHtml(adminText)}</span>`;
      }

      renderMetrics();
      renderOrders();
      renderMenusTable();
      renderManualMenuSelect();
      renderTablesGrid();
      syncParkiranFormAndPreview();
    } catch (err) {
      console.error(err);
      showToast(err.message || "Gagal memuat data dari database.", "error");
    }
  }
  window.loadAllDashboardData = loadAllDashboardData;

  function renderMetrics() {
    const totalTables = state.tables.length || 30;
    const emptyCount = state.tables.filter((t) => t.status === "empty").length;
    const occupiedCount = state.tables.filter((t) => t.status !== "empty").length;

    const activeMenus = state.menus.filter((m) => Number(m.is_available) === 1).length;
    const soldoutMenus = state.menus.filter((m) => Number(m.is_available) !== 1).length;

    const pendingOrders = state.orders.filter((o) => o.payment_status === "pending");
    const paidOrders = state.orders.filter((o) => o.payment_status === "paid");

    const pendingAmount = pendingOrders.reduce((sum, o) => sum + Number(o.total_amount || 0), 0);
    const paidRevenue = paidOrders.reduce((sum, o) => sum + Number(o.total_amount || 0), 0);

    const emptyEl = document.getElementById("metric-empty-tables");
    if (emptyEl) {
      emptyEl.textContent = String(emptyCount);
      if (emptyEl.nextElementSibling) {
        emptyEl.nextElementSibling.textContent = `/ ${totalTables}`;
      }
    }
    const occEl = document.getElementById("metric-occupied-tables");
    if (occEl) occEl.textContent = `${occupiedCount} meja`;

    const actMenuEl = document.getElementById("metric-active-menus");
    if (actMenuEl) actMenuEl.textContent = String(activeMenus);
    const soldMenuEl = document.getElementById("metric-soldout-menus");
    if (soldMenuEl) soldMenuEl.textContent = `${soldoutMenus} menu`;

    const pendOrdEl = document.getElementById("metric-pending-orders");
    if (pendOrdEl) pendOrdEl.textContent = String(pendingOrders.length);
    const pendAmtEl = document.getElementById("metric-pending-amount");
    if (pendAmtEl) pendAmtEl.textContent = formatRp(pendingAmount);

    const paidOrdEl = document.getElementById("metric-paid-orders");
    if (paidOrdEl) paidOrdEl.textContent = String(paidOrders.length);
    const paidRevEl = document.getElementById("metric-paid-revenue");
    if (paidRevEl) paidRevEl.textContent = formatRp(paidRevenue);
  }

  function renderOrderFilterButtons() {
    document.querySelectorAll(".order-filter-btn").forEach((btn) => {
      const isActive = btn.dataset.orderFilter === state.orderFilter;
      btn.className = isActive
        ? "order-filter-btn rounded-full bg-[#7a0a0a] px-4 py-1.5 text-xs font-extrabold text-white transition cursor-pointer"
        : "order-filter-btn rounded-full border border-slate-200 bg-slate-50 px-4 py-1.5 text-xs font-extrabold text-slate-700 hover:bg-slate-100 transition cursor-pointer";
    });
  }

  function renderOrders() {
    renderOrderFilterButtons();
    const listEl = document.getElementById("orders-list-container");
    if (!listEl) return;

    const q = state.orderSearch.trim().toLowerCase();
    const filtered = state.orders.filter((o) => {
      const matchStatus = state.orderFilter === "all" || o.payment_status === state.orderFilter;
      const tblLabel = o.table_number ? `meja ${o.table_number}` : "take away";
      const matchQ =
        !q ||
        String(o.invoice_code || "").toLowerCase().includes(q) ||
        String(o.barcode_code || "").toLowerCase().includes(q) ||
        String(o.customer_name || "").toLowerCase().includes(q) ||
        tblLabel.includes(q);
      return matchStatus && matchQ;
    });

    if (!filtered.length) {
      listEl.innerHTML = `<div class="rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-8 text-center text-xs font-bold text-slate-400">Belum ada pesanan yang sesuai filter.</div>`;
      renderOrderDetail(null);
      return;
    }

    if (!filtered.some((o) => Number(o.id) === Number(state.selectedOrderId))) {
      state.selectedOrderId = filtered[0].id;
    }

    listEl.innerHTML = filtered
      .map((o) => {
        const isSelected = Number(o.id) === Number(state.selectedOrderId);
        const isPaid = o.payment_status === "paid";
        const badgeClass = isPaid
          ? "bg-emerald-100 text-emerald-800"
          : "bg-amber-100 text-amber-800";
        const statusText = isPaid ? "LUNAS" : "MENUNGGU BAYAR";
        const tblText = o.table_number ? `Meja ${String(o.table_number).padStart(2, "0")}` : "Take Away";

        return `
          <div onclick="selectOrder(${o.id})"
            class="rounded-2xl border p-4 transition cursor-pointer ${
              isSelected
                ? "border-[#7a0a0a] bg-red-50/30 shadow-xs"
                : "border-slate-200 bg-white hover:border-slate-300"
            }">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <span class="text-xs font-black text-slate-900">${escapeHtml(o.invoice_code)}</span>
                <span class="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-extrabold text-slate-700">${tblText}</span>
                ${o.is_addon ? `<span class="rounded-md bg-amber-200 px-2 py-0.5 text-[10px] font-black text-amber-950">TAMBAHAN</span>` : ""}
              </div>
              <span class="rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${badgeClass}">${statusText}</span>
            </div>

            <div class="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <span class="font-bold text-slate-800">${escapeHtml(o.customer_name)}</span>
                <span class="text-slate-400"> &bull; ${escapeHtml((o.payment_method || "").toUpperCase())} &bull; Dapur: <b>${escapeHtml(o.kitchen_status || "queued")}</b></span>
              </div>
              <span class="text-sm font-black text-brand-red">${formatRp(o.total_amount)}</span>
            </div>
          </div>
        `;
      })
      .join("");

    const current = state.orders.find((o) => Number(o.id) === Number(state.selectedOrderId)) || null;
    renderOrderDetail(current);
  }

  function selectOrder(orderId) {
    state.selectedOrderId = Number(orderId);
    renderOrders();
  }
  window.selectOrder = selectOrder;

  function renderOrderDetail(order) {
    const panel = document.getElementById("order-detail-panel");
    if (!panel) return;

    if (!order) {
      panel.innerHTML = `<div class="text-center py-10 text-xs font-bold text-slate-400">Pilih pesanan untuk melihat rincian nota.</div>`;
      return;
    }

    const isPaid = order.payment_status === "paid";
    const items = order.items || [];
    const itemsHtml = items.length
      ? items
          .map(
            (it) => `
          <div class="flex items-start justify-between gap-2 border-b border-slate-200/70 pb-2 last:border-none last:pb-0">
            <div>
              <div class="font-bold text-slate-900">${escapeHtml(it.item_name)} <span class="text-slate-500">x${Number(it.qty || 1)}</span></div>
              ${it.note ? `<div class="text-[11px] text-amber-800 font-semibold">Catatan: ${escapeHtml(it.note)}</div>` : ""}
              ${it.split_person ? `<div class="text-[11px] text-slate-500">Patungan: ${escapeHtml(it.split_person)}</div>` : ""}
            </div>
            <div class="font-extrabold text-slate-800">${formatRp(Number(it.qty || 1) * Number(it.unit_price || 0))}</div>
          </div>
        `
          )
          .join("")
      : `<div class="text-slate-400 italic">Tidak ada rincian item.</div>`;

    panel.innerHTML = `
      <div class="flex items-start justify-between gap-2 border-b border-slate-200 pb-3">
        <div>
          <span class="text-[10px] font-extrabold uppercase tracking-wider text-maroon">Detail Pesanan</span>
          <h4 class="text-base font-black text-slate-950">${escapeHtml(order.invoice_code)}</h4>
          <p class="text-[11px] font-semibold text-slate-500">Kode Scan: <b>${escapeHtml(order.barcode_code || "-")}</b> &bull; ${order.table_number ? `Meja ${order.table_number}` : "Take Away"}</p>
        </div>
        <span class="rounded-full px-2.5 py-1 text-[10px] font-extrabold ${isPaid ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}">
          ${isPaid ? "LUNAS" : "MENUNGGU BAYAR"}
        </span>
      </div>

      <div class="space-y-1 text-xs">
        <div><span class="text-slate-500 font-semibold">Pemesan:</span> <b class="text-slate-900">${escapeHtml(order.customer_name)}</b></div>
        ${order.customer_wa ? `<div><span class="text-slate-500 font-semibold">WhatsApp:</span> <b class="text-slate-800">${escapeHtml(order.customer_wa)}</b></div>` : ""}
        <div><span class="text-slate-500 font-semibold">Metode:</span> <b class="text-slate-800">${escapeHtml((order.payment_method || "").toUpperCase())}</b> &bull; <span class="text-slate-500 font-semibold">Bill:</span> <b class="text-slate-800">${escapeHtml((order.bill_mode || "single").toUpperCase())}</b></div>
      </div>

      <div class="rounded-xl border border-slate-200 bg-white p-3 space-y-2 text-xs">
        <div class="text-[11px] font-extrabold text-slate-500 uppercase">Item Pesanan</div>
        ${itemsHtml}
      </div>

      <div class="flex items-center justify-between border-t border-slate-200 pt-3">
        <span class="text-xs font-extrabold text-slate-500">Total Tagihan</span>
        <span class="text-xl font-black text-brand-red">${formatRp(order.total_amount)}</span>
      </div>

      <div class="flex flex-wrap gap-2 pt-1">
        ${
          !isPaid
            ? `<button type="button" onclick="confirmOrderPaid(${order.id})" class="flex-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 py-2.5 px-3 text-xs font-extrabold text-white cursor-pointer">
                 Konfirmasi LUNAS &amp; Kirim Dapur
               </button>`
            : `<span class="flex-1 rounded-xl bg-emerald-50 border border-emerald-200 py-2.5 px-3 text-center text-xs font-extrabold text-emerald-800">
                 Sudah Lunas (Status Dapur: ${escapeHtml(order.kitchen_status || "queued")})
               </span>`
        }
        <button type="button" onclick="openReceiptModal(${order.id})" class="rounded-xl border border-slate-300 bg-white hover:bg-slate-100 py-2.5 px-3.5 text-xs font-extrabold text-slate-800 cursor-pointer">
          Nota
        </button>
      </div>
    `;
  }

  async function confirmOrderPaid(orderId) {
    try {
      await apiRequest("/api/orders/confirm-payment", {
        method: "POST",
        body: JSON.stringify({ order_id: Number(orderId) }),
      });
      showToast("Pembayaran dikonfirmasi LUNAS & diteruskan ke dapur.", "success");
      await loadAllDashboardData();
    } catch (err) {
      showToast(err.message, "error");
    }
  }
  window.confirmOrderPaid = confirmOrderPaid;

  function openReceiptModal(orderId) {
    const order = state.orders.find((o) => Number(o.id) === Number(orderId));
    if (!order) return;
    document.getElementById("rm-store-label").textContent = state.settings.store_name || "MEJAPASS Kedai Utama";

    const itemsRows = (order.items || [])
      .map(
        (it) => `
      <div class="flex justify-between text-xs">
        <span>${escapeHtml(it.item_name)} x${Number(it.qty || 1)}</span>
        <b>${formatRp(Number(it.qty || 1) * Number(it.unit_price || 0))}</b>
      </div>
    `
      )
      .join("");

    document.getElementById("rm-body").innerHTML = `
      <div class="flex justify-between"><span>Invoice</span><b>${escapeHtml(order.invoice_code)}</b></div>
      <div class="flex justify-between"><span>Barcode</span><b>${escapeHtml(order.barcode_code || "-")}</b></div>
      <div class="flex justify-between"><span>Pemesan</span><b>${escapeHtml(order.customer_name)}</b></div>
      <div class="flex justify-between"><span>Meja</span><b>${order.table_number ? `Meja ${order.table_number}` : "Take Away"}</b></div>
      <div class="border-t border-dashed border-slate-300 pt-2 space-y-1">${itemsRows}</div>
      <div class="border-t border-dashed border-slate-300 pt-2 flex justify-between text-sm font-black">
        <span>TOTAL</span>
        <span class="text-brand-red">${formatRp(order.total_amount)}</span>
      </div>
    `;
    document.getElementById("receipt-modal").classList.remove("hidden");
  }
  window.openReceiptModal = openReceiptModal;

  function renderManualMenuSelect() {
    const sel = document.getElementById("mo-menu-item");
    if (!sel) return;
    const uniqueMenus = dedupeMenus(state.menus);
    const availableMenus = uniqueMenus.filter((m) => Number(m.is_available) === 1);
    const source = availableMenus.length ? availableMenus : uniqueMenus;
    sel.innerHTML = source
      .map((m) => `<option value="${m.id}">${escapeHtml(m.name)} — ${formatRp(m.price)}</option>`)
      .join("");
  }

  function findMatchingScanOrder() {
    const codeInput = (document.getElementById("scan-order-id")?.value || "").trim().toLowerCase();
    const tableInput = Number(document.getElementById("scan-table-no")?.value || 0);
    const resultBox = document.getElementById("scan-match-result");

    let found = null;
    if (codeInput) {
      found = state.orders.find(
        (o) =>
          String(o.id) === codeInput ||
          String(o.invoice_code || "").toLowerCase() === codeInput ||
          String(o.barcode_code || "").toLowerCase() === codeInput
      );
    }
    if (!found && tableInput > 0) {
      found =
        state.orders.find(
          (o) => Number(o.table_number) === tableInput && o.payment_status === "pending"
        ) || state.orders.find((o) => Number(o.table_number) === tableInput);
    }

    state.matchedScanOrder = found || null;
    if (!resultBox) return;

    if (!found) {
      resultBox.innerHTML = `<span class="text-red-700 font-bold">Order tidak ditemukan. Periksa kembali ID/Invoice atau Nomor Meja.</span>`;
      return;
    }

    resultBox.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div class="font-black text-slate-900">${escapeHtml(found.invoice_code)} (${escapeHtml(found.barcode_code || "-")})</div>
          <div class="text-[11px] text-slate-600">Pemesan: <b>${escapeHtml(found.customer_name)}</b> &bull; ${found.table_number ? `Meja ${found.table_number}` : "Take Away"} &bull; Status: <b>${escapeHtml(found.payment_status.toUpperCase())}</b></div>
        </div>
        <div class="text-sm font-black text-brand-red">${formatRp(found.total_amount)}</div>
      </div>
    `;
  }

  function ensureEditMenuModal() {
    if (document.getElementById("edit-menu-modal")) return;

    const modal = document.createElement("div");
    modal.id = "edit-menu-modal";
    modal.className = "hidden fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4";
    modal.innerHTML = `
      <div class="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-slate-200">
        <div class="flex items-center justify-between border-b border-slate-200 pb-3">
          <div>
            <span class="text-[10px] font-extrabold uppercase tracking-wider text-maroon">Katalog Menu</span>
            <h3 id="edit-menu-modal-title" class="text-base font-black text-slate-900">Edit Menu</h3>
          </div>
          <button id="btn-close-edit-menu-modal" type="button"
            class="rounded-xl bg-slate-100 hover:bg-slate-200 px-3 py-1.5 text-xs font-black text-slate-700 cursor-pointer">
            Tutup &times;
          </button>
        </div>

        <form id="edit-menu-form" class="space-y-3 text-xs">
          <input id="edit-menu-id" type="hidden" />

          <div>
            <label class="block font-extrabold text-slate-600 mb-1">Nama Menu *</label>
            <input id="edit-menu-name" type="text" required
              class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 font-semibold text-slate-900 focus:bg-white focus:border-[#7a0a0a] focus:outline-none" />
          </div>

          <div class="grid grid-cols-2 gap-3">
            <div>
              <label class="block font-extrabold text-slate-600 mb-1">Kategori *</label>
              <select id="edit-menu-cat"
                class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-bold text-slate-800 focus:bg-white focus:border-[#7a0a0a] focus:outline-none">
                <option value="Makanan">Makanan</option>
                <option value="Minuman">Minuman</option>
                <option value="Cemilan">Cemilan</option>
              </select>
            </div>
            <div>
              <label class="block font-extrabold text-slate-600 mb-1">Harga (Rp) *</label>
              <input id="edit-menu-price" type="number" min="0" step="500" required
                class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 font-semibold text-slate-900 focus:bg-white focus:border-[#7a0a0a] focus:outline-none" />
            </div>
          </div>

          <div>
            <label class="block font-extrabold text-slate-600 mb-1">Link Foto (Google Drive / Cloudinary / Lokal)</label>
            <input id="edit-menu-image" type="text" placeholder="https://..."
              class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 font-medium text-slate-900 focus:bg-white focus:border-[#7a0a0a] focus:outline-none" />
          </div>

          <label class="flex items-center gap-2 pt-1 font-bold text-slate-700 cursor-pointer">
            <input id="edit-menu-available" type="checkbox" class="rounded border-slate-300" />
            <span>Menu tersedia (aktif di katalog)</span>
          </label>

          <div class="flex gap-2.5 pt-2">
            <button id="btn-cancel-edit-menu" type="button"
              class="flex-1 rounded-xl bg-slate-100 hover:bg-slate-200 py-2.5 font-extrabold text-slate-700 cursor-pointer">
              Batal
            </button>
            <button type="submit"
              class="flex-1 rounded-xl bg-[#7a0a0a] hover:bg-[#a30d0d] py-2.5 font-extrabold text-white cursor-pointer">
              Simpan Perubahan
            </button>
          </div>
        </form>
      </div>
    `;
    document.body.appendChild(modal);

    const closeModal = () => modal.classList.add("hidden");
    document.getElementById("btn-close-edit-menu-modal")?.addEventListener("click", closeModal);
    document.getElementById("btn-cancel-edit-menu")?.addEventListener("click", closeModal);
    modal.addEventListener("click", (e) => {
      if (e.target === modal) closeModal();
    });

    document.getElementById("edit-menu-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const menuId = Number(document.getElementById("edit-menu-id")?.value || 0);
      const name = (document.getElementById("edit-menu-name")?.value || "").trim();
      const category = document.getElementById("edit-menu-cat")?.value || "Makanan";
      const price = Math.max(0, Number(document.getElementById("edit-menu-price")?.value || 0));
      const image_url = (document.getElementById("edit-menu-image")?.value || "").trim();
      const is_available = Boolean(document.getElementById("edit-menu-available")?.checked);

      if (!menuId || !name) {
        showToast("Nama menu wajib diisi.", "error");
        return;
      }

      try {
        await apiRequest(`/api/menus/${menuId}`, {
          method: "PATCH",
          body: JSON.stringify({ name, category, price, image_url, is_available }),
        });
        closeModal();
        showToast(`Menu "${name}" berhasil diperbarui.`, "success");
        await loadAllDashboardData();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }

  function openEditMenuModal(menuId) {
    ensureEditMenuModal();
    const menu = state.menus.find((m) => Number(m.id) === Number(menuId));
    if (!menu) {
      showToast("Data menu tidak ditemukan.", "error");
      return;
    }

    document.getElementById("edit-menu-modal-title").textContent = `Edit Menu #${menu.id}`;
    document.getElementById("edit-menu-id").value = String(menu.id);
    document.getElementById("edit-menu-name").value = menu.name || "";
    document.getElementById("edit-menu-cat").value = menu.category || "Makanan";
    document.getElementById("edit-menu-price").value = String(Number(menu.price || 0));
    document.getElementById("edit-menu-image").value = menu.image_url || "";
    document.getElementById("edit-menu-available").checked = Number(menu.is_available) === 1;

    document.getElementById("edit-menu-modal")?.classList.remove("hidden");
  }
  window.openEditMenuModal = openEditMenuModal;

  async function deleteMenuItem(menuId) {
    const menu = state.menus.find((m) => Number(m.id) === Number(menuId));
    const label = menu ? `"${menu.name}" (#${menu.id})` : `menu #${menuId}`;
    const confirmed = window.confirm(`Yakin ingin menghapus ${label} dari katalog?`);
    if (!confirmed) return;

    try {
      await apiRequest(`/api/menus/${Number(menuId)}`, {
        method: "DELETE",
      });
      showToast(`${label} berhasil dihapus.`, "success");
      await loadAllDashboardData();
    } catch (err) {
      showToast(err.message, "error");
    }
  }
  window.deleteMenuItem = deleteMenuItem;

  function renderMenusTable() {
    const tbody = document.getElementById("menus-table-body");
    if (!tbody) return;

    document.querySelectorAll(".menu-cat-btn").forEach((btn) => {
      const active = btn.dataset.menuCat === state.menuCategory;
      btn.className = active
        ? "menu-cat-btn rounded-full bg-[#7a0a0a] px-3.5 py-1.5 text-xs font-extrabold text-white cursor-pointer"
        : "menu-cat-btn rounded-full border border-slate-200 bg-slate-50 px-3.5 py-1.5 text-xs font-extrabold text-slate-700 hover:bg-slate-100 cursor-pointer";
    });

    const q = state.menuSearch.trim().toLowerCase();
    const filtered = state.menus.filter((m) => {
      const matchCat = state.menuCategory === "Semua" || (m.category || "").toLowerCase() === state.menuCategory.toLowerCase();
      const matchQ = !q || (m.name || "").toLowerCase().includes(q);
      return matchCat && matchQ;
    });

    if (!filtered.length) {
      tbody.innerHTML = `<tr><td colspan="6" class="py-8 text-center text-slate-400 font-bold">Belum ada data menu.</td></tr>`;
      return;
    }

    tbody.innerHTML = filtered
      .map((m) => {
        const available = Number(m.is_available) === 1;
        return `
          <tr class="hover:bg-slate-50/80">
            <td class="py-3 px-4 font-bold text-slate-500">#${m.id}</td>
            <td class="py-3 px-4 font-extrabold text-slate-900">${escapeHtml(m.name)}</td>
            <td class="py-3 px-4 font-bold text-slate-600">${escapeHtml(m.category)}</td>
            <td class="py-3 px-4 font-extrabold text-slate-900">${formatRp(m.price)}</td>
            <td class="py-3 px-4 max-w-xs truncate text-[11px] text-slate-500">${escapeHtml(m.image_url || "Belum ada link")}</td>
            <td class="py-3 px-4 text-center">
              <div class="inline-flex items-center justify-center gap-1.5 flex-wrap">
                <button type="button" onclick="toggleMenuAvailability(${m.id}, ${available ? 0 : 1})"
                  class="rounded-full px-3 py-1 text-[11px] font-extrabold cursor-pointer ${
                    available
                      ? "bg-emerald-100 text-emerald-800 hover:bg-emerald-200"
                      : "bg-red-100 text-red-800 hover:bg-red-200"
                  }">
                  ${available ? "Tersedia" : "Habis"}
                </button>
                <button type="button" onclick="openEditMenuModal(${m.id})"
                  class="rounded-lg border border-slate-300 bg-white hover:bg-slate-100 px-2.5 py-1 text-[11px] font-extrabold text-slate-700 cursor-pointer">
                  Edit
                </button>
                <button type="button" onclick="deleteMenuItem(${m.id})"
                  class="rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 px-2.5 py-1 text-[11px] font-extrabold text-red-700 cursor-pointer">
                  Hapus
                </button>
              </div>
            </td>
          </tr>
        `;
      })
      .join("");
  }

  async function toggleMenuAvailability(menuId, nextAvail) {
    try {
      await apiRequest(`/api/menus/${Number(menuId)}`, {
        method: "PATCH",
        body: JSON.stringify({ is_available: Boolean(nextAvail) }),
      });
      showToast("Status stok menu diperbarui di database.", "success");
      await loadAllDashboardData();
    } catch (err) {
      showToast(err.message, "error");
    }
  }
  window.toggleMenuAvailability = toggleMenuAvailability;

  function renderTablesGrid() {
    const grid = document.getElementById("tables-grid-container");
    if (!grid) return;

    const pendingTableSet = new Set(
      state.orders
        .filter((o) => o.payment_status === "pending" && o.table_number)
        .map((o) => Number(o.table_number))
    );

    const list = state.tables.length
      ? state.tables
      : Array.from({ length: 30 }, (_, i) => ({ table_number: i + 1, status: "empty" }));

    grid.innerHTML = list
      .map((t) => {
        const no = Number(t.table_number);
        const rawStatus = (t.status || "empty").toLowerCase();
        const hasPending = pendingTableSet.has(no);

        let cardStyle = "border-emerald-300 bg-emerald-50/80 text-emerald-950";
        let labelText = "Kosong";

        if (hasPending) {
          cardStyle = "border-amber-300 bg-amber-50 text-amber-950";
          labelText = "Menunggu Bayar";
        } else if (rawStatus === "occupied") {
          cardStyle = "border-[#7a0a0a]/50 bg-red-50 text-red-950";
          labelText = "Terisi";
        } else if (rawStatus === "cleaning") {
          cardStyle = "border-slate-300 bg-slate-100 text-slate-700";
          labelText = "Dibersihkan";
        } else if (rawStatus === "inactive") {
          cardStyle = "border-slate-200 bg-slate-50 text-slate-400";
          labelText = "Nonaktif";
        }

        return `
          <button type="button" onclick="openTableModal(${no})"
            class="rounded-2xl border p-3.5 text-left transition hover:shadow-sm cursor-pointer ${cardStyle}">
            <div class="text-sm font-black">Meja ${String(no).padStart(2, "0")}</div>
            <div class="mt-1 text-[11px] font-extrabold">${labelText}</div>
          </button>
        `;
      })
      .join("");
  }

  function openTableModal(tableNo) {
    state.activeTableModalNo = Number(tableNo);
    const tbl = state.tables.find((t) => Number(t.table_number) === state.activeTableModalNo);
    document.getElementById("tam-title").textContent = `Status Meja ${String(tableNo).padStart(2, "0")}`;
    document.getElementById("tam-desc").textContent = `Status saat ini di database: ${(tbl?.status || "empty").toUpperCase()}. Pilih status baru untuk meja ini.`;
    document.getElementById("table-action-modal").classList.remove("hidden");
  }
  window.openTableModal = openTableModal;

  function syncParkiranFormAndPreview() {
    const isGreen = Boolean(state.parkiran.canDineIn);
    const btnGreen = document.getElementById("btn-gate-green");
    const btnRed = document.getElementById("btn-gate-red");

    if (btnGreen && btnRed) {
      btnGreen.className = isGreen
        ? "rounded-2xl border-2 border-emerald-600 bg-emerald-100 p-4 text-left transition cursor-pointer ring-2 ring-emerald-500/30"
        : "rounded-2xl border-2 border-emerald-200 bg-emerald-50/50 p-4 text-left transition cursor-pointer opacity-75";
      btnRed.className = !isGreen
        ? "rounded-2xl border-2 border-[#e60000] bg-red-100 p-4 text-left transition cursor-pointer ring-2 ring-red-500/30"
        : "rounded-2xl border-2 border-red-200 bg-red-50/60 p-4 text-left transition cursor-pointer opacity-75";
    }

    const welcome = (document.getElementById("pk-welcome-text")?.value || "").trim() || state.parkiran.welcomeText;
    const status = document.getElementById("pk-status")?.value || state.parkiran.parkingStatus;
    const slots = Number(document.getElementById("pk-slots")?.value ?? state.parkiran.parkingSlots);
    const announcement = (document.getElementById("pk-announcement")?.value || "").trim() || state.parkiran.announcement;

    const totalTables = state.tables.length || 30;
    const emptyCount = state.tables.filter((t) => t.status === "empty").length;

    const card = document.getElementById("parkiran-preview-card");
    if (card) {
      card.className = `rounded-[26px] border-t-4 border-white/40 p-6 sm:p-7 text-white shadow-xl space-y-5 transition-colors ${
        isGreen ? "bg-emerald-600" : "bg-[#b91c1c]"
      }`;
    }

    const badgeEl = document.getElementById("preview-pk-badge");
    if (badgeEl) {
      badgeEl.textContent = isGreen ? "HIJAU &bull; BISA MAKAN DI TEMPAT" : "MERAH &bull; PENUH / TAKE AWAY";
    }
    const welEl = document.getElementById("preview-pk-welcome");
    if (welEl) welEl.textContent = welcome;
    const annEl = document.getElementById("preview-pk-announcement");
    if (annEl) annEl.textContent = announcement;
    const tblEl = document.getElementById("preview-pk-tables");
    if (tblEl) tblEl.textContent = `${emptyCount} / ${totalTables} Meja`;
    const slotEl = document.getElementById("preview-pk-slots");
    if (slotEl) slotEl.textContent = `${status} (±${slots})`;
  }

  function bindEvents() {
    document.querySelectorAll(".ws-tab").forEach((btn) => {
      btn.addEventListener("click", () => switchWorkspaceTab(btn.dataset.workspaceTab));
    });

    document.querySelectorAll(".order-filter-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.orderFilter = btn.dataset.orderFilter;
        renderOrders();
      });
    });

    document.getElementById("order-search-input")?.addEventListener("input", (e) => {
      state.orderSearch = e.target.value || "";
      renderOrders();
    });

    document.querySelectorAll(".menu-cat-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.menuCategory = btn.dataset.menuCat;
        renderMenusTable();
      });
    });

    document.getElementById("menu-search-input")?.addEventListener("input", (e) => {
      state.menuSearch = e.target.value || "";
      renderMenusTable();
    });

    document.getElementById("add-menu-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = (document.getElementById("new-menu-name")?.value || "").trim();
      const category = document.getElementById("new-menu-cat")?.value || "Makanan";
      const price = Number(document.getElementById("new-menu-price")?.value || 0);
      const image_url = (document.getElementById("new-menu-drive")?.value || "").trim();

      try {
        await apiRequest("/api/menus", {
          method: "POST",
          body: JSON.stringify({ name, category, price, image_url, is_available: true }),
        });
        e.target.reset();
        showToast("Menu baru berhasil disimpan ke database.", "success");
        await loadAllDashboardData();
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    const manualModal = document.getElementById("manual-order-modal");
    document.getElementById("btn-open-manual-order")?.addEventListener("click", () => {
      renderManualMenuSelect();
      manualModal?.classList.remove("hidden");
    });
    document.getElementById("btn-close-manual-modal")?.addEventListener("click", () => manualModal?.classList.add("hidden"));
    document.getElementById("btn-cancel-manual")?.addEventListener("click", () => manualModal?.classList.add("hidden"));

    document.getElementById("manual-order-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const tableNumber = Number(document.getElementById("mo-table")?.value || 1);
      const paymentMethod = document.getElementById("mo-pay")?.value || "kasir";
      const customerName = (document.getElementById("mo-customer")?.value || "").trim();
      const menuId = Number(document.getElementById("mo-menu-item")?.value || 0);
      const qty = Math.max(1, Number(document.getElementById("mo-qty")?.value || 1));
      const desiredStatus = document.getElementById("mo-status")?.value || "paid";

      const menuObj = state.menus.find((m) => Number(m.id) === menuId);
      if (!menuObj) {
        showToast("Pilih menu terlebih dahulu.", "error");
        return;
      }

      try {
        const createdRes = await apiRequest("/api/orders", {
          method: "POST",
          body: JSON.stringify({
            table_number: tableNumber,
            order_type: "dine_in",
            bill_mode: "single",
            customer_name: customerName,
            payment_method: paymentMethod,
            items: [
              {
                menu_id: menuObj.id,
                item_name: menuObj.name,
                unit_price: Number(menuObj.price),
                qty,
              },
            ],
          }),
        });

        const newOrderId = createdRes.order?.id;
        if (newOrderId && desiredStatus === "paid" && createdRes.order?.payment_status !== "paid") {
          await apiRequest("/api/orders/confirm-payment", {
            method: "POST",
            body: JSON.stringify({ order_id: newOrderId }),
          });
        }

        e.target.reset();
        manualModal?.classList.add("hidden");
        showToast("Order manual tersimpan ke database.", "success");
        await loadAllDashboardData();
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    const receiptModal = document.getElementById("receipt-modal");
    document.getElementById("btn-close-receipt-modal")?.addEventListener("click", () => receiptModal?.classList.add("hidden"));
    document.getElementById("btn-done-receipt-modal")?.addEventListener("click", () => receiptModal?.classList.add("hidden"));
    document.getElementById("btn-print-receipt-action")?.addEventListener("click", () => {
      receiptModal?.classList.add("hidden");
      showToast("Nota dikirim ke printer kasir.", "success");
    });

    const tamModal = document.getElementById("table-action-modal");
    document.getElementById("btn-close-tam")?.addEventListener("click", () => tamModal?.classList.add("hidden"));
    document.querySelectorAll(".tam-status-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const tableNo = state.activeTableModalNo;
        if (!tableNo) return;
        const chosen = btn.dataset.setTableStatus;
        const backendStatus = chosen === "pending" ? "occupied" : chosen;

        try {
          await apiRequest(`/api/tables/${tableNo}/status`, {
            method: "PATCH",
            body: JSON.stringify({ status: backendStatus }),
          });
          tamModal?.classList.add("hidden");
          showToast(`Status Meja ${String(tableNo).padStart(2, "0")} diperbarui.`, "success");
          await loadAllDashboardData();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });

    document.getElementById("scan-nota-file")?.addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      stopWebcam();
      const reader = new FileReader();
      reader.onload = () => {
        document.getElementById("scan-nota-preview-img").src = reader.result;
        document.getElementById("scan-nota-filename").textContent = file.name;
        document.getElementById("scan-nota-preview-wrap").classList.remove("hidden");
        document.getElementById("scan-nota-empty-box").classList.add("hidden");
      };
      reader.readAsDataURL(file);
    });

    document.getElementById("btn-clear-nota-img")?.addEventListener("click", () => {
      document.getElementById("scan-nota-file").value = "";
      document.getElementById("scan-nota-preview-wrap").classList.add("hidden");
      document.getElementById("scan-nota-empty-box").classList.remove("hidden");
    });

    document.getElementById("btn-toggle-webcam")?.addEventListener("click", async () => {
      if (state.webcamStream) {
        stopWebcam();
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        state.webcamStream = stream;
        const video = document.getElementById("scan-nota-video");
        const capBtn = document.getElementById("btn-capture-webcam");
        video.srcObject = stream;
        video.classList.remove("hidden");
        capBtn.classList.remove("hidden");
      } catch (_) {
        showToast("Kamera tidak dapat diakses. Gunakan tombol Pilih / Foto Nota.", "error");
      }
    });

    document.getElementById("btn-capture-webcam")?.addEventListener("click", () => {
      const video = document.getElementById("scan-nota-video");
      const canvas = document.getElementById("scan-nota-canvas");
      if (!video || !canvas) return;
      canvas.width = video.videoWidth || 640;
      canvas.height = video.videoHeight || 480;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL("image/jpeg", 0.9);
      document.getElementById("scan-nota-preview-img").src = dataUrl;
      document.getElementById("scan-nota-filename").textContent = "kamera-nota.jpg";
      document.getElementById("scan-nota-preview-wrap").classList.remove("hidden");
      document.getElementById("scan-nota-empty-box").classList.add("hidden");
      stopWebcam();
    });

    document.getElementById("btn-find-order-from-scan")?.addEventListener("click", findMatchingScanOrder);

    document.getElementById("btn-confirm-scanned-order")?.addEventListener("click", async () => {
      if (!state.matchedScanOrder) {
        findMatchingScanOrder();
      }
      if (!state.matchedScanOrder) {
        showToast("Cari dan cocokkan order terlebih dahulu.", "error");
        return;
      }
      const targetCode = state.matchedScanOrder.invoice_code;
      await confirmOrderPaid(state.matchedScanOrder.id);
      const resBox = document.getElementById("scan-match-result");
      if (resBox) {
        resBox.className = "rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-emerald-950 font-bold";
        resBox.textContent = `Order ${targetCode} sudah ditandai LUNAS & dikirim ke dapur.`;
      }
      state.matchedScanOrder = null;
    });

    document.getElementById("btn-gate-green")?.addEventListener("click", () => {
      state.parkiran.canDineIn = true;
      state.parkiran.mode = "green";
      syncParkiranFormAndPreview();
    });

    document.getElementById("btn-gate-red")?.addEventListener("click", () => {
      state.parkiran.canDineIn = false;
      state.parkiran.mode = "red";
      syncParkiranFormAndPreview();
    });

    ["pk-welcome-text", "pk-status", "pk-slots", "pk-announcement"].forEach((id) => {
      document.getElementById(id)?.addEventListener("input", syncParkiranFormAndPreview);
      document.getElementById(id)?.addEventListener("change", syncParkiranFormAndPreview);
    });

    document.getElementById("parkiran-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      state.parkiran.welcomeText = (document.getElementById("pk-welcome-text")?.value || "").trim() || state.parkiran.welcomeText;
      state.parkiran.parkingStatus = document.getElementById("pk-status")?.value || state.parkiran.parkingStatus;
      state.parkiran.parkingSlots = Number(document.getElementById("pk-slots")?.value ?? state.parkiran.parkingSlots);
      state.parkiran.announcement = (document.getElementById("pk-announcement")?.value || "").trim() || state.parkiran.announcement;
      persistParkiranToStorage();
      syncParkiranFormAndPreview();

      try {
        await apiRequest("/api/settings", {
          method: "PATCH",
          body: JSON.stringify({
            force_takeaway: state.parkiran.canDineIn ? 0 : 1,
          }),
        });
        showToast("Status layar depan / mode operasional disimpan ke database.", "success");
        await loadAllDashboardData();
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    const logoutModal = document.getElementById("logout-confirm-modal");
    document.getElementById("btn-open-logout-modal")?.addEventListener("click", () => logoutModal?.classList.remove("hidden"));
    document.getElementById("btn-cancel-logout")?.addEventListener("click", () => logoutModal?.classList.add("hidden"));
  }

  document.addEventListener("DOMContentLoaded", async () => {
    bindEvents();
    switchWorkspaceTab("orders");
    await loadAllDashboardData();
  });
})();
