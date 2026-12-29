"""Starts Agora by itself when you open your Windows session, without a window: `python -m agora autostart on`.

A scheduled task of your own account (no administrator rights) runs it with pythonw. The task tries again every five
minutes, so Agora comes back if it stopped; while it runs, Windows ignores the extra starts."""
from __future__ import annotations

import os
import subprocess
import sys
import tempfile
from pathlib import Path
from xml.sax.saxutils import escape

from .config import DATA_DIR, ROOT

TASK = "Agora"
LOG = DATA_DIR / "agora.log"

XML = """<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Agora answers CineGraph's questions from this PC.</Description></RegistrationInfo>
  <Triggers>
    <LogonTrigger><Enabled>true</Enabled><UserId>{user}</UserId><Delay>PT30S</Delay></LogonTrigger>
    <TimeTrigger>
      <Repetition><Interval>PT5M</Interval><StopAtDurationEnd>false</StopAtDurationEnd></Repetition>
      <StartBoundary>2026-01-01T00:00:00</StartBoundary><Enabled>true</Enabled>
    </TimeTrigger>
  </Triggers>
  <Principals><Principal id="Author"><UserId>{user}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>true</StartWhenAvailable><ExecutionTimeLimit>PT0S</ExecutionTimeLimit><Priority>7</Priority>
  </Settings>
  <Actions Context="Author"><Exec><Command>{exe}</Command><Arguments>-m agora serve --no-browser</Arguments><WorkingDirectory>{cwd}</WorkingDirectory></Exec></Actions>
</Task>
"""


def task_xml(user: str, exe: str, cwd: str) -> str:
    return XML.format(user=escape(user), exe=escape(exe), cwd=escape(cwd))


def _schtasks(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(["schtasks", *args], capture_output=True, text=True, errors="replace", creationflags=subprocess.CREATE_NO_WINDOW)


def turn(action: str) -> str:
    """on | off | status. Returns what to tell the person."""
    if sys.platform != "win32":
        return "This starts Agora with Windows. Elsewhere, run `python -m agora serve --no-browser` from your system's own service manager."
    if action == "status":
        on = _schtasks("/Query", "/TN", TASK).returncode == 0
        return f"Agora {'starts with your session' if on else 'does not start by itself'}. Log: {LOG}"
    if action == "off":
        _schtasks("/End", "/TN", TASK)
        r = _schtasks("/Delete", "/TN", TASK, "/F")
        return "Agora no longer starts by itself." if r.returncode == 0 else (r.stderr or r.stdout).strip()
    exe = Path(sys.executable).with_name("pythonw.exe")
    user = f"{os.environ.get('USERDOMAIN', '')}\\{os.environ['USERNAME']}".lstrip("\\")
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "agora.xml"
        path.write_text(task_xml(user, str(exe), str(ROOT)), encoding="utf-16")
        r = _schtasks("/Create", "/TN", TASK, "/XML", str(path), "/F")
    if r.returncode:
        return (r.stderr or r.stdout).strip()
    _schtasks("/Run", "/TN", TASK)
    return f"Agora now starts with your Windows session, and it is starting. Log: {LOG}"


def log_when_windowless() -> None:
    """pythonw has nowhere to print, and the server refuses to start without: write to a file, restarted when it gets long."""
    if sys.stdout is not None and sys.stderr is not None:
        return
    LOG.parent.mkdir(parents=True, exist_ok=True)
    long = LOG.exists() and LOG.stat().st_size > 1_000_000
    sys.stdout = sys.stderr = open(LOG, "w" if long else "a", encoding="utf-8", buffering=1)  # noqa: SIM115 - kept open for the whole run
