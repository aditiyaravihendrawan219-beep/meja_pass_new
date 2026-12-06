import os
from dotenv import load_dotenv
from flask import Flask, redirect, url_for
from db import init_db
from routes.pages_routes import pages_bp
from routes.api_routes import api_bp

load_dotenv()


def create_app() -> Flask:
    app = Flask(__name__)
    app.config["SECRET_KEY"] = os.environ.get("SECRET_KEY", "mejapass-dev-secret-key")

    try:
        # seed=False agar data tidak bertambah otomatis tiap start / reload
        init_db(seed=False)
    except Exception as exc:
        print(f"[MEJAPASS DB INIT WARNING]: {exc}")

    app.register_blueprint(pages_bp)
    app.register_blueprint(api_bp)

    # Shortcut untuk langsung mengetes halaman pelanggan meja 01 jika membuka /test-pelanggan
    @app.route("/test-pelanggan")
    def test_pelanggan_shortcut():
        return redirect(url_for("pages.meja_page", table_no=1))

    return app


app = create_app()

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=True)