import os
from functools import wraps
from flask import Blueprint, render_template, request, redirect, url_for, session, flash
from werkzeug.security import generate_password_hash, check_password_hash
from db import get_db

pages_bp = Blueprint("pages", __name__)

PRIVILEGED_ROLES = {"owner", "kepala_admin"}
VALID_ROLES = {"kasir", "lapangan", "dapur", "kepala_admin", "owner"}
_SYSTEM_TABLES_READY = False

ROLE_REDIRECT = {
    "owner": "/admin",
    "kepala_admin": "/admin",
    "kasir": "/admin",
    "lapangan": "/lapangan",
    "dapur": "/dapur",
}


def _get_owner_emails():
    raw = os.environ.get("OWNER_EMAILS", "aditiyaravi@gmail.com")
    return {e.strip().lower() for e in raw.split(",") if e.strip()}


def _ensure_system_tables(db):
    global _SYSTEM_TABLES_READY
    if _SYSTEM_TABLES_READY:
        return
    db.execute(
        """
        CREATE TABLE IF NOT EXISTS admins (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            email TEXT NOT NULL UNIQUE,
            display_name TEXT,
            password_hash TEXT NOT NULL,
            role TEXT NOT NULL DEFAULT 'kasir',
            created_at TEXT DEFAULT (datetime('now'))
        )
        """
    )
    db.execute(
        """
        CREATE TABLE IF NOT EXISTS store_settings (
            setting_key TEXT PRIMARY KEY,
            setting_value TEXT NOT NULL,
            updated_at TEXT DEFAULT (datetime('now'))
        )
        """
    )
    _SYSTEM_TABLES_READY = True


def _load_store_settings(db) -> dict:
    defaults = {
        "store_name": "MEJAPASS Kedai Utama",
        "qris_label": "QRIS MEJAPASS OFFICIAL",
        "receipt_note": "Terima kasih telah berkunjung ke MEJAPASS!",
    }
    rows = db.query("SELECT setting_key, setting_value FROM store_settings")
    for row in rows:
        key = row.get("setting_key")
        if key in defaults and row.get("setting_value") is not None:
            defaults[key] = row["setting_value"]
    return defaults


def login_required(allowed_roles=None):
    def decorator(f):
        @wraps(f)
        def wrapper(*args, **kwargs):
            staff = session.get("staff")
            if not staff:
                role_hint = allowed_roles[0] if allowed_roles else "kasir"
                return redirect(url_for("pages.admin_login_page", role=role_hint))

            db = get_db()
            try:
                _ensure_system_tables(db)
                rows = db.query(
                    "SELECT id, email, display_name, role FROM admins WHERE id = ? LIMIT 1",
                    (staff.get("id"),),
                )
            finally:
                db.close()

            if not rows:
                session.pop("staff", None)
                flash("Sesi berakhir karena akun tidak ditemukan.", "error")
                return redirect(url_for("pages.admin_login_page"))

            fresh = rows[0]
            effective_role = (fresh.get("role") or "kasir").strip().lower()
            if fresh["email"].lower() in _get_owner_emails() and effective_role not in PRIVILEGED_ROLES:
                effective_role = "owner"

            staff["email"] = fresh["email"]
            staff["display_name"] = fresh.get("display_name") or fresh["email"].split("@")[0]
            staff["role"] = effective_role
            staff["can_manage_settings"] = effective_role in PRIVILEGED_ROLES
            session["staff"] = staff

            if allowed_roles and effective_role not in allowed_roles:
                flash("Anda tidak memiliki akses ke halaman tersebut.", "error")
                return redirect(ROLE_REDIRECT.get(effective_role, "/admin/login"))
            return f(*args, **kwargs)
        return wrapper
    return decorator


@pages_bp.route("/")
def home_page():
    return render_template("meja.html", table_no=1)


@pages_bp.route("/meja/<int:table_no>")
def meja_page(table_no):
    return render_template("meja.html", table_no=table_no)


@pages_bp.route("/admin/login", methods=["GET", "POST"])
def admin_login_page():
    requested_role = (request.values.get("role") or "kasir").strip().lower()
    if requested_role not in ROLE_REDIRECT:
        requested_role = "kasir"

    if request.method == "GET":
        return render_template("admin_login.html", role=requested_role, mode="login")

    email = (request.form.get("email") or "").strip().lower()
    password = request.form.get("password") or ""

    if not email.endswith("@gmail.com"):
        return render_template(
            "admin_login.html",
            error="Email staf wajib menggunakan @gmail.com.",
            email=email,
            role=requested_role,
            mode="login",
        )

    db = get_db()
    try:
        _ensure_system_tables(db)
        rows = db.query(
            "SELECT id, email, display_name, password_hash, role FROM admins WHERE email = ? LIMIT 1",
            (email,),
        )
    finally:
        db.close()

    if not rows:
        return render_template(
            "admin_login.html",
            error="Email staf belum terdaftar. Silakan Buat Akun Staf terlebih dahulu.",
            email=email,
            role=requested_role,
            mode="login",
        )

    admin = rows[0]
    if not check_password_hash(admin["password_hash"], password):
        return render_template(
            "admin_login.html",
            error="Password salah. Periksa kembali kata sandi Anda.",
            email=email,
            role=requested_role,
            mode="login",
        )

    effective_role = (admin.get("role") or "kasir").strip().lower()
    if email in _get_owner_emails() and effective_role not in PRIVILEGED_ROLES:
        effective_role = "owner"

    if effective_role not in PRIVILEGED_ROLES and effective_role != requested_role:
        return render_template(
            "admin_login.html",
            error=f"Email ini terdaftar sebagai {effective_role.upper()}, bukan {requested_role.upper()}.",
            email=email,
            role=requested_role,
            mode="login",
        )

    session["staff"] = {
        "id": admin["id"],
        "email": admin["email"],
        "display_name": admin.get("display_name") or admin["email"].split("@")[0],
        "role": effective_role,
        "can_manage_settings": effective_role in PRIVILEGED_ROLES,
    }

    if effective_role in PRIVILEGED_ROLES and requested_role in ROLE_REDIRECT:
        return redirect(ROLE_REDIRECT[requested_role])
    return redirect(ROLE_REDIRECT.get(effective_role, "/admin"))


@pages_bp.route("/admin/register", methods=["POST"])
def admin_register_page():
    requested_role = (request.form.get("role") or "kasir").strip().lower()
    if requested_role not in {"kasir", "lapangan", "dapur"}:
        requested_role = "kasir"

    email = (request.form.get("email") or "").strip().lower()
    password = request.form.get("password") or ""
    reg_token = (request.form.get("reg_token") or "").strip()
    expected_token = (os.environ.get("ADMIN_REG_TOKEN") or "MEJAPASS-2026").strip()

    if not email.endswith("@gmail.com"):
        return render_template(
            "admin_login.html",
            error="Registrasi ditolak: Email staf wajib menggunakan @gmail.com.",
            email=email,
            role=requested_role,
            mode="register",
        )

    if len(password) < 6:
        return render_template(
            "admin_login.html",
            error="Password minimal 6 karakter.",
            email=email,
            role=requested_role,
            mode="register",
        )

    if reg_token != expected_token:
        return render_template(
            "admin_login.html",
            error="Token Rahasia Kedai tidak valid.",
            email=email,
            role=requested_role,
            mode="register",
        )

    role = "owner" if email in _get_owner_emails() else requested_role

    db = get_db()
    try:
        _ensure_system_tables(db)
        existing = db.query("SELECT id FROM admins WHERE email = ? LIMIT 1", (email,))
        if existing:
            return render_template(
                "admin_login.html",
                error="Email ini sudah terdaftar. Silakan langsung Masuk Akun.",
                email=email,
                role=requested_role,
                mode="login",
            )

        display_name = email.split("@")[0].replace(".", " ").replace("_", " ").title()
        pwd_hash = generate_password_hash(password)
        db.execute(
            "INSERT INTO admins (email, display_name, password_hash, role) VALUES (?, ?, ?, ?)",
            (email, display_name, pwd_hash, role),
        )
        created = db.query(
            "SELECT id, email, display_name, role FROM admins WHERE email = ? LIMIT 1",
            (email,),
        )[0]
    finally:
        db.close()

    session["staff"] = {
        "id": created["id"],
        "email": created["email"],
        "display_name": created["display_name"],
        "role": created["role"],
        "can_manage_settings": created["role"] in PRIVILEGED_ROLES,
    }
    return redirect(ROLE_REDIRECT.get(requested_role, ROLE_REDIRECT.get(role, "/admin")))


@pages_bp.route("/admin/logout")
def admin_logout():
    session.pop("staff", None)
    return redirect(url_for("pages.admin_login_page"))


@pages_bp.route("/admin")
@login_required(["kasir", "kepala_admin", "owner"])
def dashboard_kasir():
    return render_template("admin_kasir.html", staff=session["staff"])


@pages_bp.route("/admin/pengaturan", methods=["GET", "POST"])
@login_required(["kepala_admin", "owner"])
def admin_pengaturan_page():
    current_staff = session["staff"]
    db = get_db()
    try:
        _ensure_system_tables(db)

        if request.method == "POST":
            action = (request.form.get("action") or "").strip()

            if action == "save_store_settings":
                store_name = (request.form.get("store_name") or "").strip() or "MEJAPASS Kedai Utama"
                qris_label = (request.form.get("qris_label") or "").strip() or "QRIS MEJAPASS OFFICIAL"
                receipt_note = (request.form.get("receipt_note") or "").strip() or "Terima kasih telah berkunjung ke MEJAPASS!"

                for key, val in [
                    ("store_name", store_name),
                    ("qris_label", qris_label),
                    ("receipt_note", receipt_note),
                ]:
                    db.execute(
                        """
                        INSERT INTO store_settings (setting_key, setting_value, updated_at)
                        VALUES (?, ?, datetime('now'))
                        ON CONFLICT(setting_key) DO UPDATE SET
                            setting_value = excluded.setting_value,
                            updated_at = datetime('now')
                        """,
                        (key, val),
                    )
                flash("Pengaturan kedai berhasil disimpan.", "success")

            elif action == "update_role":
                try:
                    target_id = int(request.form.get("staff_id") or 0)
                except ValueError:
                    target_id = 0

                new_role = (request.form.get("new_role") or "").strip().lower()
                if target_id <= 0 or new_role not in VALID_ROLES:
                    flash("Data akun atau role tidak valid.", "error")
                elif new_role == "owner" and current_staff.get("role") != "owner":
                    flash("Hanya Owner yang dapat menetapkan jabatan Owner.", "error")
                else:
                    db.execute("UPDATE admins SET role = ? WHERE id = ?", (new_role, target_id))
                    flash("Hak akses staf berhasil diperbarui.", "success")

            elif action == "delete_staff":
                try:
                    target_id = int(request.form.get("staff_id") or 0)
                except ValueError:
                    target_id = 0

                if target_id <= 0:
                    flash("ID akun staf tidak valid.", "error")
                elif target_id == int(current_staff.get("id")):
                    flash("Tidak dapat menghapus akun Anda sendiri.", "error")
                else:
                    db.execute("DELETE FROM admins WHERE id = ?", (target_id,))
                    flash("Akun staf berhasil dihapus.", "success")

            elif action == "delete_order":
                if (current_staff.get("role") or "").strip().lower() != "owner":
                    flash("Hanya Owner yang dapat menghapus nota secara permanen dari database.", "error")
                else:
                    raw_order_id = (request.form.get("order_id") or "").strip()
                    try:
                        order_id = int(raw_order_id)
                    except ValueError:
                        order_id = 0

                    if order_id <= 0:
                        flash("ID nota tidak valid.", "error")
                    else:
                        target_orders = db.query(
                            "SELECT id, invoice_code, table_number FROM orders WHERE id = ? LIMIT 1",
                            (order_id,),
                        )
                        if not target_orders:
                            flash("Nota tidak ditemukan atau sudah dihapus.", "error")
                        else:
                            target = target_orders[0]
                            inv_code = target.get("invoice_code") or f"#{order_id}"
                            db.execute("DELETE FROM order_items WHERE order_id = ?", (order_id,))
                            db.execute("DELETE FROM orders WHERE id = ?", (order_id,))

                            tbl_no = target.get("table_number")
                            if tbl_no:
                                remaining = db.query(
                                    "SELECT id FROM orders WHERE table_number = ? LIMIT 1",
                                    (tbl_no,),
                                )
                                if not remaining:
                                    db.execute(
                                        "UPDATE tables SET status = 'empty' WHERE table_number = ?",
                                        (tbl_no,),
                                    )

                            flash(f"Nota {inv_code} berhasil dihapus permanen dari database.", "success")

        staff_list = db.query(
            "SELECT id, email, display_name, role, created_at FROM admins ORDER BY id ASC"
        )
        orders_list = []
        if session["staff"].get("role") == "owner":
            orders_list = db.query(
                """
                SELECT id, invoice_code, table_number, customer_name, payment_method,
                       payment_status, total_amount, created_at
                FROM orders
                ORDER BY id DESC
                LIMIT 100
                """
            )
        store_settings = _load_store_settings(db)
    finally:
        db.close()

    current_token = (os.environ.get("ADMIN_REG_TOKEN") or "MEJAPASS-2026").strip()
    return render_template(
        "admin_pengaturan.html",
        staff=session["staff"],
        staff_list=staff_list,
        orders_list=orders_list,
        settings=store_settings,
        current_token=current_token,
    )


@pages_bp.route("/lapangan")
@login_required(["lapangan", "kepala_admin", "owner"])
def dashboard_lapangan():
    return render_template("admin_lapangan.html", staff=session["staff"])


@pages_bp.route("/dapur")
@login_required(["dapur", "kepala_admin", "owner"])
def dashboard_dapur():
    return render_template("dapur.html", staff=session["staff"])


@pages_bp.route("/parkiran", methods=["GET"])
def parkiran_display_page():
    return render_template("parkiran.html")