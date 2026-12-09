import importlib
import ipaddress
import threading
import time
import tkinter as tk
from pathlib import Path

try:
    from wakeonlan import send_magic_packet
except ImportError:
    send_magic_packet = None

try:
    from samsungtvws import SamsungTVWS
except ImportError:
    SamsungTVWS = None


TV_IP = "192.168.178.61"
TV_MAC = "38:8c:ef:e8:e8:d4"
APP_NAME = "TkSamsungRemote"
TOKEN_FILE_NAME = "samsung_token.txt"

WOL_RETRIES = 4
WOL_DELAY_SECONDS = 1.0

APP_SHORTCUTS = {
    "NETFLIX": {
        "name_hints": ["netflix"],
        "app_ids": ["11101200001", "3201907018807"],
        "fallback_keys": ["KEY_NETFLIX"],
    },
    "PRIME VIDEO": {
        "name_hints": ["prime", "amazon"],
        "app_ids": ["3201512006785"],
        "fallback_keys": ["KEY_AMAZON", "KEY_PRIME_VIDEO"],
    },
    "DISNEY+": {
        "name_hints": ["disney"],
        "app_ids": ["3201901017640"],
        "fallback_keys": ["KEY_DISNEYPLUS", "KEY_DISNEY"],
    },
    "TV PLUS": {
        "name_hints": ["tv plus", "samsung tv plus"],
        "app_ids": ["3201606009684"],
        "fallback_keys": ["KEY_CH_LIST", "KEY_TV"],
    },
}


class SamsungRemoteApp:
    def __init__(self, root: tk.Tk):
        self.root = root
        self.root.title("Samsung Fernbedienung")
        self.root.geometry("330x760")
        self.root.configure(bg="#0f1116")
        self.root.resizable(False, False)

        self.status_var = tk.StringVar(value="Bereit")
        self.token_file_path = Path(__file__).resolve().with_name(TOKEN_FILE_NAME)

        self._remote = None
        self._remote_port = None
        self._remote_lock = threading.Lock()
        self._app_cache = []
        self._app_cache_ts = 0.0

        self._build_ui()
        self.root.protocol("WM_DELETE_WINDOW", self.on_close)

    def _build_ui(self):
        outer = tk.Frame(self.root, bg="#0f1116")
        outer.pack(fill="both", expand=True, padx=12, pady=12)

        remote = tk.Frame(
            outer,
            bg="#1f2430",
            highlightbackground="#2f3645",
            highlightthickness=2,
            bd=0,
        )
        remote.pack(fill="both", expand=True, padx=14, pady=(6, 10))

        top = tk.Frame(remote, bg="#1f2430")
        top.pack(fill="x", padx=10, pady=(16, 12))
        for col in range(4):
            top.grid_columnconfigure(col, weight=1)
        self._button(top, "⏻", self.power_toggle, 0, 0, bg="#8b1e2d", width=4)
        self._button(top, "123", self.open_number_color, 0, 1, width=4)
        self._button(top, "⚙", self.open_settings, 0, 2, width=4)
        self._button(top, "🎤", self.voice_button, 0, 3, width=4)

        nav = tk.Frame(remote, bg="#1f2430")
        nav.pack(pady=(4, 14))
        for col in range(3):
            nav.grid_columnconfigure(col, weight=1)
        self._button(nav, "▲", lambda: self.send_key_async("KEY_UP", "Hoch"), 0, 1, width=5, height=2)
        self._button(nav, "◀", lambda: self.send_key_async("KEY_LEFT", "Links"), 1, 0, width=5, height=2)
        self._button(nav, "OK", lambda: self.send_key_async("KEY_ENTER", "OK"), 1, 1, bg="#3a4254", width=6, height=2)
        self._button(nav, "▶", lambda: self.send_key_async("KEY_RIGHT", "Rechts"), 1, 2, width=5, height=2)
        self._button(nav, "▼", lambda: self.send_key_async("KEY_DOWN", "Runter"), 2, 1, width=5, height=2)

        middle = tk.Frame(remote, bg="#1f2430")
        middle.pack(fill="x", padx=26, pady=(0, 14))
        for col in range(3):
            middle.grid_columnconfigure(col, weight=1)
        self._button(middle, "↩", lambda: self.send_key_async("KEY_RETURN", "Zurück"), 0, 0, width=6)
        self._button(middle, "⌂", lambda: self.send_key_async("KEY_HOME", "Home"), 0, 1, width=6)
        self._button(middle, "⏯", lambda: self.send_key_async("KEY_PLAY_PAUSE", "Play/Pause"), 0, 2, width=6)

        bars = tk.Frame(remote, bg="#1f2430")
        bars.pack(fill="x", padx=30, pady=(0, 16))
        bars.grid_columnconfigure(0, weight=1)
        bars.grid_columnconfigure(1, weight=1)

        vol = tk.Frame(bars, bg="#1f2430")
        vol.grid(row=0, column=0, padx=8)
        self._button(vol, "+", lambda: self.send_key_async("KEY_VOLUP", "Lauter"), 0, 0, width=7, height=2)
        self._button(vol, "🔇", lambda: self.send_key_async("KEY_MUTE", "Stumm"), 1, 0, width=7, height=2)
        self._button(vol, "-", lambda: self.send_key_async("KEY_VOLDOWN", "Leiser"), 2, 0, width=7, height=2)

        ch = tk.Frame(bars, bg="#1f2430")
        ch.grid(row=0, column=1, padx=8)
        self._button(ch, "⌃", lambda: self.send_key_async("KEY_CHUP", "Kanal +"), 0, 0, width=7, height=2)
        self._button(ch, "LIST", lambda: self.send_key_async("KEY_CH_LIST", "Senderliste"), 1, 0, width=7, height=2)
        self._button(ch, "⌄", lambda: self.send_key_async("KEY_CHDOWN", "Kanal -"), 2, 0, width=7, height=2)

        apps = tk.Frame(remote, bg="#1f2430")
        apps.pack(fill="x", padx=24, pady=(0, 10))
        for col in range(2):
            apps.grid_columnconfigure(col, weight=1)
        self._button(apps, "NETFLIX", lambda: self.launch_app_async("NETFLIX"), 0, 0, width=12, bg="#262c38")
        self._button(apps, "PRIME VIDEO", lambda: self.launch_app_async("PRIME VIDEO"), 0, 1, width=12, bg="#262c38")
        self._button(apps, "DISNEY+", lambda: self.launch_app_async("DISNEY+"), 1, 0, width=12, bg="#262c38")
        self._button(apps, "TV PLUS", lambda: self.launch_app_async("TV PLUS"), 1, 1, width=12, bg="#262c38")

        status = tk.Label(
            outer,
            textvariable=self.status_var,
            fg="#e9edf5",
            bg="#0f1116",
            font=("Arial", 10, "bold"),
            anchor="w",
            justify="left",
            wraplength=300,
        )
        status.pack(fill="x")

    def _button(
        self,
        parent,
        text,
        command,
        row,
        col,
        *,
        bg="#2c3240",
        fg="white",
        width=6,
        height=1,
    ):
        btn = tk.Button(
            parent,
            text=text,
            command=command,
            bg=bg,
            fg=fg,
            width=width,
            height=height,
            relief="flat",
            bd=0,
            activebackground="#485065",
            activeforeground="white",
            font=("Arial", 10, "bold"),
            padx=4,
            pady=6,
        )
        btn.grid(row=row, column=col, padx=4, pady=4, sticky="nsew")
        parent.grid_columnconfigure(col, weight=1)
        return btn

    def set_status(self, text: str):
        self.root.after(0, lambda: self.status_var.set(text))

    def run_async(self, func):
        threading.Thread(target=func, daemon=True).start()

    def _build_broadcast_targets(self):
        targets = {"255.255.255.255"}
        try:
            network = ipaddress.ip_network(f"{TV_IP}/24", strict=False)
            targets.add(str(network.broadcast_address))
        except ValueError:
            pass
        return sorted(targets)

    def _ensure_samsung_lib(self):
        global SamsungTVWS
        if SamsungTVWS is not None:
            return SamsungTVWS
        try:
            module = importlib.import_module("samsungtvws")
            SamsungTVWS = module.SamsungTVWS
            return SamsungTVWS
        except Exception as exc:
            raise RuntimeError(
                "Fehlendes Modul: python3 -m pip install samsungtvws"
            ) from exc

    def _connect_remote(self):
        tv_class = self._ensure_samsung_lib()
        last_exc = None
        attempts = [
            {"port": 8002, "token_file": str(self.token_file_path)},
            {"port": 8001, "token_file": None},
        ]

        for attempt in attempts:
            try:
                remote = tv_class(
                    host=TV_IP,
                    port=attempt["port"],
                    name=APP_NAME,
                    token_file=attempt["token_file"],
                    timeout=5,
                    key_press_delay=0.2,
                )
                return remote, attempt["port"]
            except Exception as exc:
                last_exc = exc

        raise RuntimeError(f"Keine Verbindung zum TV ({last_exc})")

    def _reset_remote(self):
        if self._remote is not None:
            try:
                self._remote.close()
            except Exception:
                pass
        self._remote = None
        self._remote_port = None

    def _execute_with_remote(self, action):
        with self._remote_lock:
            if self._remote is None:
                self._remote, self._remote_port = self._connect_remote()
            try:
                action(self._remote)
                return self._remote_port
            except Exception:
                self._reset_remote()

            self._remote, self._remote_port = self._connect_remote()
            action(self._remote)
            return self._remote_port

    def _send_key(self, key: str):
        return self._execute_with_remote(lambda remote: remote.send_key(key))

    def send_key_async(self, key: str, label: str):
        def task():
            try:
                port = self._send_key(key)
                self.set_status(f"{label} ✅ (Port {port})")
            except Exception as exc:
                self.set_status(f"{label} fehlgeschlagen ❌ ({exc})")

        self.run_async(task)

    def send_key_candidates_async(self, keys, label: str):
        def task():
            last_exc = None
            for key in keys:
                try:
                    port = self._send_key(key)
                    self.set_status(f"{label} ✅ (Port {port})")
                    return
                except Exception as exc:
                    last_exc = exc
            self.set_status(f"{label} fehlgeschlagen ❌ ({last_exc})")

        self.run_async(task)

    def _send_wol(self):
        if send_magic_packet is None:
            raise RuntimeError("Fehlendes Modul: python3 -m pip install wakeonlan")

        for _ in range(WOL_RETRIES):
            for target in self._build_broadcast_targets():
                send_magic_packet(TV_MAC, ip_address=target, port=9)
                send_magic_packet(TV_MAC, ip_address=target, port=7)
            time.sleep(WOL_DELAY_SECONDS)

    def power_toggle(self):
        def task():
            try:
                port = self._send_key("KEY_POWER")
                self.set_status(f"Power gesendet ✅ (Port {port})")
                return
            except Exception:
                pass

            try:
                self._send_wol()
                self.set_status("TV aufwecken gesendet ✅ (Wake-on-LAN)")
            except Exception as exc:
                self.set_status(f"Power fehlgeschlagen ❌ ({exc})")

        self.run_async(task)

    def open_number_color(self):
        self.send_key_candidates_async(["KEY_MORE", "KEY_123", "KEY_TOOLS"], "123/Color")

    def open_settings(self):
        self.send_key_candidates_async(["KEY_SETTINGS", "KEY_MENU"], "Einstellungen")

    def voice_button(self):
        def task():
            try:
                port = self._execute_with_remote(
                    lambda remote: remote.hold_key("KEY_BT_VOICE", 0.5)
                )
                self.set_status(f"Voice ✅ (Port {port})")
            except Exception:
                try:
                    port = self._send_key("KEY_BT_VOICE")
                    self.set_status(f"Voice ✅ (Port {port})")
                except Exception as exc:
                    self.set_status(f"Voice nicht verfügbar ❌ ({exc})")

        self.run_async(task)

    def _get_cached_apps(self, remote):
        now = time.time()
        if self._app_cache and now - self._app_cache_ts < 90:
            return self._app_cache

        try:
            self._app_cache = remote.app_list() or []
            self._app_cache_ts = now
        except Exception:
            self._app_cache = []
            self._app_cache_ts = now
        return self._app_cache

    def _launch_app_with_remote(self, remote, app_name: str):
        if app_name not in APP_SHORTCUTS:
            raise RuntimeError("Unbekannter App-Shortcut")
        config = APP_SHORTCUTS[app_name]

        for app in self._get_cached_apps(remote):
            app_id = str(app.get("appId") or app.get("app_id") or app.get("id") or "")
            app_title = str(app.get("name") or app.get("title") or app.get("app_name") or "")
            haystack = f"{app_title} {app_id}".lower()
            if app_id and any(hint in haystack for hint in config["name_hints"]):
                remote.run_app(app_id)
                return

        for app_id in config["app_ids"]:
            try:
                remote.run_app(app_id)
                return
            except Exception:
                pass

        for key in config["fallback_keys"]:
            try:
                remote.send_key(key)
                return
            except Exception:
                pass

        raise RuntimeError("App konnte nicht gestartet werden")

    def launch_app_async(self, app_name: str):
        def task():
            try:
                port = self._execute_with_remote(
                    lambda remote: self._launch_app_with_remote(remote, app_name)
                )
                self.set_status(f"{app_name} gestartet ✅ (Port {port})")
            except Exception as exc:
                self.set_status(f"{app_name} fehlgeschlagen ❌ ({exc})")

        self.run_async(task)

    def on_close(self):
        with self._remote_lock:
            self._reset_remote()
        self.root.destroy()


def main():
    root = tk.Tk()
    SamsungRemoteApp(root)
    root.mainloop()


if __name__ == "__main__":
    main()
