"""Deterministic Windows capture stress cases. No real windows, input, or messages."""
from pathlib import Path
from types import SimpleNamespace
import importlib.util
import tempfile
import unittest
from unittest.mock import patch, Mock

import numpy as np
import cv2

spec = importlib.util.spec_from_file_location("visual", Path(__file__).with_name("capture-wechat-visual.py"))
v = importlib.util.module_from_spec(spec)
spec.loader.exec_module(v)


class Clock:
    def strftime(self, fmt):
        return "103000"

    def __init__(self):
        self.now = 0
        self.callback = lambda: None

    def monotonic(self):
        return self.now

    def sleep(self, interval):
        self.now += interval
        self.callback()


def card(name, download=True, size=1024, label=""):
    return dict(name=name, not_downloaded=download, size_mb=size / 1048576, size_label=label,
                y1=120, x1=105, cx=120, cy=155)


def item(txt, x, y):
    return dict(text=txt, x1=x, x2=x+50, y1=y, y2=y+20, cx=x+25, cy=y+10, w=50, h=20)




class FastCapture(unittest.TestCase):
    """Timing and identity invariants using synthetic frames and a fake clock."""

    def setUp(self):
        self.clock=Clock()
        self.cb=Mock()
        self.gui=SimpleNamespace(GetForegroundWindow=lambda:7,IsWindow=lambda h:True)
        fake=patch.multiple(v, time=self.clock, wg=self.gui, cb=self.cb,
                            _clipboard_from_weixin=Mock(return_value=True),
                            RapidOCR=Mock(),send_click=Mock(), send_wheel=Mock(), emit_progress=Mock(),
                            grab_window_painted=Mock())
        fake.start()
        self.addCleanup(fake.stop)
        self.cap=v.VisualWeChatCapturer(SimpleNamespace(inbox_dir="",selection="latest",target_keyword=""))
        self.box=(14,74,560,714)
        self.rect=(28,47,604,775)

    def test_file_offer_is_read_once_after_the_second_publish(self):
        self.cb.GetClipboardSequenceNumber.side_effect=lambda: 1 if self.clock.now<.105 else 2
        self.cb.IsClipboardFormatAvailable.side_effect=lambda fmt: fmt==v.win32con.CF_HDROP or self.clock.now>=.105
        backup={}
        payload=("files",["image.jpg"])
        with patch.object(v, "read_clipboard_media",return_value=payload) as read:
            self.assertEqual(v.wait_clipboard_media(11,7,8,backup),payload)
        read.assert_called_once_with(11)
        self.assertEqual(backup["observed"][0],2)
        self.assertGreaterEqual(self.clock.now,.133)
        self.assertLess(self.clock.now,.2)

    def test_clipboard_delay_and_owner_change(self):
        self.cb.GetClipboardSequenceNumber.return_value=1
        self.cb.IsClipboardFormatAvailable.side_effect=lambda fmt:self.clock.now>.68
        with patch.object(v,"read_clipboard_media",return_value=("files",["a.jpg"])) as read:
            self.assertEqual(v.wait_clipboard_media(11,7,8),("files",["a.jpg"]))
            self.assertGreater(self.clock.now,.68)
            read.reset_mock()
            v._clipboard_from_weixin.return_value=False
            self.assertEqual(v.wait_clipboard_media(11,7,8),(None,None))
            read.assert_not_called()
            self.gui.GetForegroundWindow=lambda:19
            v._clipboard_from_weixin.return_value=True
            self.assertEqual(v.wait_clipboard_media(11,7,8),(None,None))
            read.assert_not_called()

    def test_delayed_file_format_has_no_nested_retry_or_preview_substitution(self):
        self.cb.GetClipboardSequenceNumber.return_value=1
        self.cb.IsClipboardFormatAvailable.return_value=True
        self.cb.GetClipboardData.side_effect=v.pywintypes.error(0,"GetClipboardData","busy")
        self.assertEqual(v.wait_clipboard_media(11,7,8),(None,None))
        self.assertGreaterEqual(self.clock.now,.35)
        self.assertLess(self.clock.now,.50)
        self.assertLessEqual(self.cb.GetClipboardData.call_count,9)
        self.assertEqual(self.cb.OpenClipboard.call_count,self.cb.CloseClipboard.call_count)
        for call in self.cb.GetClipboardData.call_args_list:
            self.assertEqual(call.args,(v.win32con.CF_HDROP,))

    def test_unrelated_content_after_weixin_offer_is_not_read(self):
        v._clipboard_from_weixin.return_value=False
        self.assertEqual(v.read_clipboard_media(11),(None,None))
        self.cb.GetClipboardData.assert_not_called()
        self.cb.CloseClipboard.assert_called_once()

    def test_released_before_file_access_and_single_format_clients_work(self):
        with tempfile.TemporaryDirectory() as tmp:
            f=Path(tmp)/"hello.docx"
            f.write_bytes(b"checked")
            self.cb.GetClipboardSequenceNumber.return_value=77
            self.cb.IsClipboardFormatAvailable.side_effect=lambda fmt:fmt==v.win32con.CF_HDROP
            self.cb.GetClipboardData.return_value=(str(f),)
            is_file=v.os.path.isfile
            def checked(path):
                self.cb.CloseClipboard.assert_called_once()
                return is_file(path)
            with patch.object(v.os.path,"isfile",checked):
                self.assertEqual(v.wait_clipboard_media(11,7,8),("files",[str(f)]))
            self.assertGreaterEqual(self.clock.now,.22)
            self.assertLess(self.clock.now,.32)

    def test_invalid_accelerated_output_is_replayed_on_onnx(self):
        batch=np.zeros((2,3,48,320),np.float32)
        for result in (np.empty((0,),np.float32),np.full((2,40,8),np.nan,np.float32),
                       np.zeros((1,40,8),np.float32)):
            native=Mock(return_value=["ok"])
            future=Mock()
            future.result.return_value.infer.return_value=[result]
            runner=v._CpuOcrSession(native,future,"rec")
            self.assertEqual(runner(batch),["ok"])
            self.assertTrue(runner.failed)
            self.assertEqual(runner(batch),["ok"])
            self.assertEqual(native.call_count,2)
            future.result.return_value.infer.assert_called_once()

    def test_late_accelerator_can_join_on_the_next_batch(self):
        source=np.zeros((3,3,48,320),np.float32)
        req=Mock()
        out=np.zeros((3,40,8),np.float32)
        req.infer.return_value=[out]
        pending=Mock()
        pending.result.side_effect=[TimeoutError(),req]
        native=Mock(return_value=["native"])
        session=v._CpuOcrSession(native,pending,"rec")
        self.assertEqual(session(source),["native"])
        self.assertIs(session(source)[0],out)
        self.assertFalse(session.failed)
        native.assert_called_once_with(source)

    def test_no_accelerator_or_different_weights_leave_native_ocr_intact(self):
        with patch.dict(v.os.environ,{"CANTOR_WECHAT_OCR":"onnx"}):
            self.assertEqual(v._prepare_ocr_sessions(),{})
        native=SimpleNamespace(session=SimpleNamespace(_model_path="custom-model.onnx"))
        rec=SimpleNamespace(session=native)
        v._install_ocr_sessions(SimpleNamespace(text_rec=rec),
                                {k:(Path("default.onnx"),Mock()) for k in ("rec","det")})
        self.assertIs(rec.session,native)

    def test_warmup_never_touches_the_desktop_or_inbox_without_host_consent(self):
        from io import StringIO
        with tempfile.TemporaryDirectory() as temp:
            inbox = Path(temp)/"pending"
            argv=["capture-wechat-visual.py", "--await-host", "--inbox-dir", str(inbox)]
            with patch.object(v.sys,"argv",argv),patch.object(v.VisualWeChatCapturer,"run") as run:
                for cmd in ("", "CANCEL\n", "CAPTURE_INVALID\n"):
                    with patch.object(v.sys,"stdin",StringIO(cmd)):
                        v.main()
                    run.assert_not_called()
                    self.assertFalse(inbox.exists())
                run.return_value={"ok":False}
                with patch.object(v.sys,"stdin",StringIO("CAPTURE\n")), patch.object(v.sys,"stdout",StringIO()):
                    v.main()
                self.assertTrue(inbox.exists())
                run.assert_called_once()

    def test_exact_overlap_is_cross_checked_on_unsampled_pixels(self):
        rng=np.random.default_rng(27)
        image=rng.integers(0,255,(1200,526),dtype=np.uint8)
        for dy in (3,60,197,300,396):
            first,second=image[:640],image[dy:dy+640].copy()
            self.assertEqual(v._verified_scroll_shift(first,second),(dy,1.0))
            second[110,3]^=1
            self.assertIsNone(v._verified_scroll_shift(first,second))
        repeated=np.tile(image[:32],(24,1))
        self.assertIsNone(v._verified_scroll_shift(repeated[:640],repeated[32:672]))

    def test_fast_directory_pass_rechecks_file_revision_and_current_month(self):
        with tempfile.TemporaryDirectory() as td, patch.object(v, "get_wechat_account_dirs", return_value=[Path(td)]):
            downloads=Path(td)/"msg/file/2026-01"
            downloads.mkdir(parents=True)
            pending=downloads/"part.PART"
            pending.write_bytes(b"abc")
            (downloads/"complete.txt").write_bytes(b"done")
            temp=Path(td)/"cache/2026-01/Message/chat/RecTmp/card/Temp/7"
            temp.parent.mkdir(parents=True)
            temp.write_bytes(b"old")
            first={}
            sizes=v.snapshot_active_temp_files(first)
            self.assertEqual(sizes,{str(temp).lower():3,str(pending).lower():3})
            self.assertEqual(first[temp],v._revision(temp.stat()))
            replacement=temp.with_name("new")
            replacement.write_bytes(b"new")
            replacement.replace(temp)
            pending.write_bytes(b"abcd")
            second={}
            self.assertEqual(v.compute_temp_download_delta(sizes,v.snapshot_active_temp_files(second)),1)
            self.assertNotEqual(first[temp],second[temp])
            self.assertEqual(second[temp],v._revision(temp.stat()))
            self.assertIsNone(v.find_local_wechat_file("complete.txt"))
            self.assertEqual(v.find_local_wechat_file("complete.txt",4/1048576),downloads/"complete.txt")

    def test_scroll_waits_for_movement_or_a_real_boundary(self):
        frame=np.full((728,576,3),240,np.uint8)
        moving=frame.copy()
        moving[123:160,120:300]=41
        settled=frame.copy()
        settled[102:139,120:300]=41
        v.grab_window_painted.side_effect=lambda *a,**kw: (self.rect,frame if self.clock.now<.18 else
                                                            moving if self.clock.now<.21 else settled)
        self.assertIs(self.cap._after_record_scroll(7,self.rect,self.box,frame),settled)
        self.assertGreaterEqual(self.clock.now,.25)
        self.clock.now=0
        v.grab_window_painted.side_effect=None
        v.grab_window_painted.return_value=(self.rect,frame)
        self.assertIs(self.cap._after_record_scroll(7,self.rect,self.box,frame),frame)
        self.assertGreaterEqual(self.clock.now,.32)
        self.gui.GetForegroundWindow=lambda:15
        with self.assertRaises(v.CaptureInputError):
            self.cap._after_record_scroll(7,self.rect,self.box,frame)

    def test_retry_skips_page_ocr_only_for_identical_body(self):
        source=np.full((728,576,3),245,np.uint8)
        source[132:308,80:290]=28
        bubble=dict(x1=80,x2=290,y1=132,y2=308,cx=185,cy=220,w=210,h=176)
        self.cap.ocr_crop=Mock(return_value=[])
        self.cap.try_right_click_copy=Mock(side_effect=[False,True,False])
        v.grab_window_painted.return_value=(self.rect,source.copy())
        self.assertTrue(self.cap.copy_record_image(7,self.rect,bubble,source))
        self.cap.ocr_crop.assert_not_called()
        changed=source.copy()
        changed[160,125]+=1
        v.grab_window_painted.return_value=(self.rect,changed)
        self.cap.detect_visual_image_bubbles=Mock(return_value=[])
        self.assertFalse(self.cap.copy_record_image(7,self.rect,bubble,source))
        self.cap.ocr_crop.assert_called_once()

    def test_latest_after_deep_history_still_requires_the_verified_bottom(self):
        self.cap._main_hwnd=7
        self.cap._require_transfer_frame=Mock()
        frames=[np.full((200,200,3),n*3,np.uint8) for n in range(16)]
        v.grab_window_painted.side_effect=[(self.rect,img) for img in [*frames,frames[-1]]]
        actual=self.cap.scroll_region_to_edge(7,self.rect,75,75,(14,30,180,180),max_bursts=48)
        self.assertIs(actual,frames[-1])
        self.assertEqual(self.cap._require_transfer_frame.call_count,15)
        self.assertEqual(v.send_wheel.call_count,16)
        self.assertFalse(self.cap.result["incomplete"])

    def test_long_scroll_stops_before_a_wheel_reaches_another_conversation(self):
        self.cap._main_hwnd=7
        self.cap._require_transfer_frame=Mock(side_effect=v.CaptureInputError("changed"))
        v.grab_window_painted.side_effect=[(self.rect,np.full((200,200,3),value,np.uint8))
                                           for value in (23,54)]
        with self.assertRaisesRegex(v.CaptureInputError,"changed"):
            self.cap.scroll_region_to_edge(7,self.rect,75,75,(14,30,180,180),max_bursts=48)
        v.send_wheel.assert_called_once()

    def test_missing_sender_is_read_only_from_its_own_line(self):
        frame=np.full((728,576,3),250,np.uint8)
        stamp=item("10:30",450,108)
        self.cap.ocr_crop=Mock(return_value=[dict(item("Alice",22,28),score=.98)])
        self.assertEqual(self.cap._recover_sender_labels(frame,[stamp],74,714),[stamp])
        cv2.putText(frame,"Alice",(82,123),cv2.FONT_HERSHEY_SIMPLEX,.43,(88,)*3)
        label=item("Bob",90,108)
        self.assertEqual(self.cap._recover_sender_labels(frame,[stamp,label],74,714),[stamp,label])
        self.cap.ocr_crop.assert_not_called()
        rows=self.cap._recover_sender_labels(frame,[stamp],74,714)
        self.assertEqual({r["text"] for r in rows},{"Alice","10:30"})
        self.assertEqual(self.cap.ocr_crop.call_count,1)
        self.cap.ocr_crop.return_value=[dict(item("Unclear",22,28),score=.4)]
        self.assertEqual(self.cap._recover_sender_labels(frame,[stamp],74,714),[stamp])


class TimedWindowInput(unittest.TestCase):
    def setUp(self):
        self.clock=Clock()
        self.native=Mock()
        self.gui=SimpleNamespace(GetClassName=lambda h:"Qt51514QWindowIcon", GetForegroundWindow=lambda:7,
            GetAncestor=lambda h,mode:h, WindowFromPoint=lambda point:7,
            IsWindowEnabled=lambda h:True, ScreenToClient=lambda h,p:(22, 44),
            SendMessageTimeout=Mock(return_value=(1,0)))
        self.api=SimpleNamespace(GetCursorPos=lambda:(-100,200),GetAsyncKeyState=lambda k:0)
        patcher=patch.multiple(v, wg=self.gui, wa=self.api, time=self.clock, position_pointer=Mock(),
                               wp=SimpleNamespace(GetWindowThreadProcessId=lambda h:(1,9)))
        patcher.start()
        self.addCleanup(patcher.stop)
        native=patch.object(v.ctypes.windll,"user32",self.native)
        native.start()
        self.addCleanup(native.stop)
        self.addCleanup(self.native.SendInput.assert_not_called)

    def test_qt_buttons_and_wheel_use_different_coordinate_spaces(self):
        v.send_click(-100,200,owner=7)
        v.send_wheel(-100,200,-120,steps=2,owner=7)
        messages=[call.args for call in self.gui.SendMessageTimeout.call_args_list]
        self.assertEqual([msg[1] for msg in messages],[0x201,0x202,0x20A,0x20A])
        self.assertEqual(messages[0][3],(44<<16)|22)
        self.assertEqual(messages[2][3],(200<<16)|(-100 & 65535))
        self.assertEqual(messages[2][2],(-120 & 65535)<<16)
        self.assertTrue(all(m[0]==7 and m[4]&2 and m[5]<=1200 for m in messages))

    def test_menu_does_not_redirect_to_parent(self):
        self.gui.WindowFromPoint=lambda pt:9
        v.send_click(-100,200,owner=(7,9))
        self.assertEqual([c.args[0] for c in self.gui.SendMessageTimeout.call_args_list],[9,9])

    def test_hung_click_is_not_replayed_via_global_input(self):
        self.gui.SendMessageTimeout.side_effect=[(1,0), OSError("timeout")]
        with self.assertRaisesRegex(v.CaptureInputError, "未重复点击"):
            v.send_click(-100,200,owner=7)
        self.assertEqual(self.gui.SendMessageTimeout.call_count,2)
        self.gui.SendMessageTimeout.side_effect=None
        self.gui.SendMessageTimeout.return_value=(0,0)
        with self.assertRaises(v.CaptureInputError):
            v.send_wheel(-100,200,120,steps=9,owner=7)
        self.assertEqual(self.gui.SendMessageTimeout.call_count,3)

    def test_foreground_is_rechecked_for_every_wheel_step(self):
        self.gui.GetForegroundWindow=Mock(side_effect=[7,8])
        with self.assertRaises(v.CaptureInputError):
            v.send_wheel(-100,200,-120,steps=4,owner=7)
        self.gui.SendMessageTimeout.assert_called_once()

    def test_pointer_user_key_and_overlay_guards(self):
        for changed,key,hit in ((True, False,7),(False,True,7),(False,False,99)):
            self.api.GetCursorPos=lambda:(0,0) if changed else (-100,200)
            self.api.GetAsyncKeyState=lambda k:0x8000 if key else 0
            self.gui.WindowFromPoint=lambda pt:hit
            with self.assertRaises(v.CaptureInputError):
                v.send_click(-100,200,owner=7)
        self.gui.SendMessageTimeout.assert_not_called()

    def test_typing_stops_on_focus_change(self):
        self.gui.GetForegroundWindow=Mock(side_effect=[7,7,8])
        with self.assertRaises(v.CaptureInputError):
            v.type_transfer_name("文件传输助手",7)
        self.gui.SendMessageTimeout.assert_called_once()
        self.assertEqual(self.gui.SendMessageTimeout.call_args.args[1:3],(0x102,ord("文")))


class WeixinNavigation(unittest.TestCase):
    """Mock desktop. Even the negative tests must never inject real input."""

    @staticmethod
    def screen(active=True, width=795, split=308, top=0):
        frame = np.full((852, width, 3), 224, np.uint8)
        frame[top+32:-8, 68:split] = (240, 238, 238)
        frame[top+32:-8, split:-8] = 250
        green = (112, 172, 21)
        for i in range(4):
            selected = i == (0 if active else 3)
            cv2.ellipse(frame, (38, top+112+48*i), (9, 8), 0, 0, 360,
                        green if selected else (99, 99, 99), -1 if selected else 2)
        cv2.circle(frame, (49, top+104), 7, (60, 60, 220), -1)
        cv2.putText(frame, "Title", (split+18, top+61), cv2.FONT_HERSHEY_SIMPLEX, .6, (20,)*3)
        return frame

    def setUp(self):
        self.clock = Clock()
        self.rect = (-837, 119, -42, 971)
        self.screen_img = self.screen()
        self.layout = v.wechat_layout(self.screen_img)
        self.win = dict(hwnd=7, pid=32, cls="Qt51514QWindowIcon")
        self.gui = SimpleNamespace(IsWindow=lambda hwnd: True, IsIconic=lambda hwnd: False,
            IsWindowVisible=lambda h: True, GetForegroundWindow=lambda: 7,
            IsWindowEnabled=lambda h: True, GetWindowRect=lambda hwnd: self.rect,
            FindWindowEx=lambda *args: 11, ShowWindow=Mock(), ClientToScreen=lambda *a: self.rect[:2])
        self.click = Mock()
        self.key = Mock()
        self.typed = Mock()
        self.grab = Mock(side_effect=lambda h: (self.rect, self.screen_img))
        stack = patch.multiple(v, wg=self.gui, wp=SimpleNamespace(GetWindowThreadProcessId=lambda h:(11,32)),
                               wa=SimpleNamespace(GetAsyncKeyState=lambda k:0), force_foreground=Mock(return_value=True),
                               time=self.clock, RapidOCR=Mock(), send_key=self.key, send_click=self.click,
                               emit_progress=Mock(), position_pointer=Mock(), type_transfer_name=self.typed,
                               grab_window=self.grab, grab_window_painted=Mock(return_value=(self.rect, self.screen_img)),
                               enum_wechat_windows=Mock(return_value=[dict(self.win, title="微信", w=795, h=852)]))
        stack.start()
        self.addCleanup(stack.stop)
        self.cap = v.VisualWeChatCapturer(SimpleNamespace(inbox_dir="",selection="latest",target_keyword=""))
        self.cap._window_layout = lambda h, f: v.wechat_layout(f)

    def prepare_manual_focus(self):
        self.cap._main_hwnd=7
        self.cap.args.manual_focus=True
        self.cap._transfer_heading=Mock(return_value=True)
        self.gui.GetWindowText=lambda h:"微信"
        self.gui.GetClassName=lambda h:self.win["cls"]
        self.gui.GetWindowLong=lambda *a:256
        self.gui.SetWindowPos=Mock()
        self.gui.WindowFromPoint=lambda p:7
        self.cursor=(9,11)
        self.focus=16
        self.gui.GetForegroundWindow=lambda:self.focus
        v.wa.GetCursorPos=lambda:self.cursor
        v.wa.SetCursorPos=Mock(side_effect=lambda pt:setattr(self,"cursor",pt))
        v.force_foreground.return_value=False
        extra=patch.multiple(v, idle_time=Mock(return_value=8),
                             _mouse_button_pair=Mock(side_effect=lambda:setattr(self,"focus",7)))
        extra.start()
        self.addCleanup(extra.stop)

    def test_manual_focus_activates_verified_title_once_and_restores_state(self):
        self.prepare_manual_focus()
        self.cap._focus_main(7)
        v._mouse_button_pair.assert_called_once_with()
        self.assertEqual(self.focus,7)
        self.assertEqual(self.cursor,(9,11))
        self.assertEqual([c.args[1] for c in self.gui.SetWindowPos.call_args_list],
                         [v.win32con.HWND_TOPMOST,v.win32con.HWND_NOTOPMOST])
        self.click.assert_not_called()

    def test_manual_focus_does_not_replay_ambiguous_input_or_remove_existing_pin(self):
        self.prepare_manual_focus()
        self.gui.GetWindowLong=lambda *args:v.win32con.WS_EX_TOPMOST
        v._mouse_button_pair.side_effect=None
        with self.assertRaises(v.CaptureInputError):
            self.cap._focus_main(7)
        with self.assertRaises(v.CaptureInputError):
            self.cap._focus_main(7)
        v._mouse_button_pair.assert_called_once()
        self.gui.SetWindowPos.assert_not_called()
        self.assertEqual(self.cursor,(9,11))

    def test_manual_focus_rechecks_occlusion_cursor_and_window_before_pressing(self):
        self.prepare_manual_focus()
        for cause in ("overlay","pointer","different","repaint","heading","key","moved"):
            with self.subTest(cause=cause):
                self.focus=16
                self.cursor=(9,11)
                self.gui.SetWindowPos.reset_mock()
                def change():
                    if self.cursor==(9,11):
                        return
                    if cause=="pointer": self.cursor=(45,65)
                    if cause=="different": self.focus=23
                self.clock.callback=change
                self.gui.WindowFromPoint=lambda p: 66 if cause=="overlay" and self.cursor!=(9,11) else 7
                self.gui.GetWindowRect=lambda h: (1,2,3,4) if cause=="moved" and self.cursor!=(9,11) else self.rect
                v.wa.GetAsyncKeyState=lambda k:0x8000 if cause=="key" and self.cursor!=(9,11) else 0
                altered=self.screen_img.copy()
                if cause=="heading":
                    altered[58,350]=7
                if cause=="repaint":
                    altered+=1
                self.grab.side_effect=lambda h:(self.rect,altered)
                self.assertFalse(self.cap._activate_transfer_title(7,16))
                v._mouse_button_pair.assert_not_called()
                self.assertEqual(self.cursor,(45,65) if cause=="pointer" else (9,11))
                self.assertEqual(self.gui.SetWindowPos.call_args.args[1],v.win32con.HWND_NOTOPMOST)

    def test_manual_focus_never_uses_other_chats_watcher_or_recent_input(self):
        self.prepare_manual_focus()
        self.cap._transfer_heading.return_value=False
        self.assertFalse(self.cap._activate_transfer_title(7,16))
        self.cap._transfer_heading.return_value=True
        v.idle_time.return_value=1.9
        self.assertFalse(self.cap._activate_transfer_title(7,16))
        v.idle_time.return_value=15
        self.cap.args.manual_focus=False
        with self.assertRaises(v.CaptureInputError):
            self.cap._focus_main(7)
        self.gui.SetWindowPos.assert_not_called()
        v._mouse_button_pair.assert_not_called()

    def test_dpi_independent_rail_and_resizable_list(self):
        for width, split, top in [(795, 308, 0), (1920, 308, 8), (900, 505, 0)]:
            for active in (False, True):
                origin = self.screen(active, width, split, top)
                for scale in (1, 1.25, 1.5, 2):
                    with self.subTest(width=width, scale=scale, tab=active):
                        f = cv2.resize(origin, None, fx=scale, fy=scale)
                        a = v.wechat_layout(f, scale, round(top*scale))
                        self.assertAlmostEqual(a.split, scale*split, delta=2)
                        self.assertAlmostEqual(a.rail, scale*68, delta=2)
                        self.assertEqual(v.chat_tab_state(f, a), active)

    def test_heading_only_accepts_the_title_band(self):
        for name in ("文 件传 输 助手","文件传输助手","File Transfer Assistant","File Transfer","檔案傳輸助手"):
            self.cap.ocr_crop = Mock(return_value=[item(name, 16, 17)])
            self.assertTrue(self.cap._transfer_heading(self.screen_img,self.layout))
            region = self.cap.ocr_crop.call_args.args[0]
            self.assertTrue(np.shares_memory(self.screen_img[29:80,310:],region))
            self.assertFalse(np.shares_memory(self.screen_img[:,:308],region))
            self.assertFalse(np.shares_memory(self.screen_img[80:],region))
        for name in ("文件传输助手的聊天记录", "文件传输助手(8)", "转发到文件传输助手", "File Transfer Group", "文件传输助于"):
            self.cap.ocr_crop = Mock(return_value=[item(name,16,17)])
            self.assertFalse(self.cap._transfer_heading(self.screen_img,self.layout))
        self.cap.ocr_crop = Mock(return_value=[item("文件传输助手",12,16), item("测试群",65,16)])
        self.assertFalse(self.cap._transfer_heading(self.screen_img,self.layout))
        self.cap.ocr_crop = Mock(return_value=[item("文件传输助手",12,16)])
        self.assertFalse(self.cap._transfer_heading(self.screen(False),self.layout))
        self.assertFalse(self.cap._transfer_heading(self.screen_img,None))

    def test_visible_but_frozen_assistant_requires_native_wake(self):
        # The title may be correct but may describe yesterday's messages.
        self.cap._responds_to_hover = Mock(side_effect=[False, False, True])
        self.cap._ensure_renderer(self.win)
        self.assertEqual(self.key.call_count, 2)
        for call in self.key.call_args_list:
            self.assertEqual(call.args, (0x57,))
            self.assertTrue(call.kwargs["ctrl"] and call.kwargs["alt"])
        self.click.assert_not_called()
        self.typed.assert_not_called()

    def test_a_live_frame_never_toggles_visibility(self):
        self.cap._responds_to_hover = Mock(return_value=True)
        self.cap._ensure_renderer(self.win)
        self.key.assert_not_called()
        self.gui.ShowWindow.assert_not_called()

    def test_hardware_renderer_is_probed_even_after_a_long_idle(self):
        self.gui.FindWindowEx=lambda h,after,cls,title:11 if cls=="MMUIRenderSubWindowHW" else 0
        self.cap._responds_to_hover=Mock(return_value=True)
        self.cap._ensure_renderer(self.win)
        self.cap._responds_to_hover.assert_called_once()
        self.key.assert_not_called()
        self.gui.ShowWindow.assert_not_called()

    def test_record_ordinals_are_based_on_complete_cards_not_grouped_text(self):
        def rows(y):
            return [item("小李的聊天记录",350,y), item("小李：[聊天记录]",350,y+22),
                    item("聊天记录",350,y+47)]
        body=(308,82,790,700)
        candidates=self.cap._whole_record_cards(
            rows(58)+rows(172)+rows(274)+rows(660),body,1)
        self.assertEqual([e["click_y"] for e in candidates],[284,182])

    def test_record_scan_deduplicates_overlap_without_deduplicating_messages(self):
        self.cap.args.max_pages=3
        self.cap._require_transfer_frame=Mock(return_value=self.layout)
        self.cap._nav_guard=Mock()
        self.cap._after_record_scroll=Mock(return_value=self.screen_img)
        body=(308,82,790,700)
        def rows(y):
            return [item("小李的聊天记录",350,y), item("小李：好",350,y+22), item("聊天记录",350,y+47)]
        self.cap.ocr_crop=Mock(side_effect=[rows(200),rows(288)+rows(500)])
        self.cap.compute_scroll_dy=Mock(return_value=(300,.99))
        with patch.object(v,"send_wheel") as wheel:
            _,card=self.cap._seek_record(7,self.rect,self.screen_img,body,2)
            self.assertEqual(card["click_y"],298)
            wheel.assert_called_once()
        self.cap.compute_scroll_dy.return_value=(-1,.6)
        self.cap.ocr_crop=Mock(return_value=rows(200))
        with patch.object(v,"send_wheel"), self.assertRaisesRegex(v.CaptureInputError,"衔接"):
            self.cap._seek_record(7,self.rect,self.screen_img,body,2)
        self.click.assert_not_called()

    def test_navigation_failure_leaves_clipboard_and_other_window_untouched(self):
        self.gui.GetForegroundWindow=lambda:19
        with patch.multiple(v, save_clipboard=Mock(), restore_clipboard=Mock(),
                            wa=SimpleNamespace(GetCursorPos=lambda: (123,456)),
                            find_main_wechat_window=Mock(return_value=self.win)), \
             patch.object(self.cap,"_ensure_renderer",side_effect=v.CaptureInputError("已切换窗口")):
            result=self.cap.run()
            self.assertFalse(result["ok"])
            self.assertTrue(result["incomplete"])
            v.save_clipboard.assert_not_called()
            v.restore_clipboard.assert_not_called()
            v.force_foreground.assert_not_called()

    def test_restore_text_image_and_dropfiles_only_after_copy(self):
        data=Mock()
        data.GetClipboardSequenceNumber.return_value=41
        with patch.object(v,"cb",data):
            v.restore_clipboard(None,32)
            data.OpenClipboard.assert_not_called()
            def check(kind, value):
                v.restore_clipboard(dict(contents=[v._clipboard_format(kind,value)],sequence=41),32)
            check("text","示例")
            data.SetClipboardData.assert_called_with(v.win32con.CF_UNICODETEXT,"示例")
            check("dib",b"binary")
            data.SetClipboardData.assert_called_with(v.win32con.CF_DIB,b"binary")
            check("hdrop",["one.txt","二.jpg"])
            fmt,raw=data.SetClipboardData.call_args.args
            self.assertEqual(fmt,v.win32con.CF_HDROP)
            self.assertEqual(raw[20:].decode("utf-16-le"),"one.txt\0二.jpg\0\0")

    def test_clipboard_newer_user_value_wins_even_while_popup_closes(self):
        data = Mock()
        data.GetClipboardSequenceNumber.return_value=12
        data.GetClipboardOwner.return_value=77
        self.gui.GetForegroundWindow=lambda:99
        with patch.object(v,"cb",data):
            old = dict(contents=[v._clipboard_format("text","示例")],sequence=11)
            v.restore_clipboard(old,45)
            data.EmptyClipboard.assert_not_called()
            v.restore_clipboard(old,32)
            data.SetClipboardData.assert_called_once_with(v.win32con.CF_UNICODETEXT,"示例")

    def test_clipboard_delayed_bitmap_and_late_second_write(self):
        for delay, repetitions in [(.1,1),(.33,2)]:
            self.clock.now=0
            data=Mock()
            state=dict(sequence=10, owner=7, delivered=False)
            def notify():
                if not state["delivered"] and self.clock.now>=delay:
                    state.update(delivered=True,owner=7,sequence=state["sequence"]+1)
            def put(fmt,value):
                state.update(sequence=state["sequence"]+1,owner=0)
            self.clock.callback=notify
            data.GetClipboardSequenceNumber.side_effect=lambda:state["sequence"]
            data.GetClipboardOwner.side_effect=lambda:state["owner"]
            data.IsClipboardFormatAvailable.side_effect=lambda fmt:fmt==v.win32con.CF_HDROP or state["delivered"]
            data.SetClipboardData.side_effect=put
            with patch.object(v,"cb",data):
                v.restore_clipboard(dict(contents=[(v.win32con.CF_UNICODETEXT,"示例")],sequence=8),32)
            self.assertTrue(state["delivered"])
            self.assertFalse(state["owner"])
            self.assertEqual(data.SetClipboardData.call_count,repetitions)
            self.assertLess(self.clock.now,1.0)

    def test_clipboard_unsupported_value_is_never_cleared(self):
        data=Mock()
        data.IsClipboardFormatAvailable.return_value=False
        with patch.object(v,"cb",data),patch.object(v,"_clipboard_has_formats",return_value=True),self.assertRaises(v.CaptureInputError):
            v.save_clipboard()
        data.EmptyClipboard.assert_not_called()
        with patch.object(v,"cb",data),patch.object(v,"_clipboard_has_formats",return_value=False):
            self.assertEqual(v.save_clipboard()["contents"],[])
        data.EmptyClipboard.assert_called_once()

    def test_empty_tray_frame_can_wake_but_blank_foreground_cannot_trigger_hotkeys(self):
        self.gui.IsWindowVisible=lambda h: self.gui.ShowWindow.called
        v.grab_window_painted.side_effect=[(None,None),(self.rect,self.screen_img),(None,None)]
        self.cap._responds_to_hover=Mock(return_value=True)
        self.cap._ensure_renderer(self.win)
        self.key.assert_called_once_with(0x57,ctrl=True,alt=True)
        self.gui.ShowWindow.assert_called_once_with(7,v.win32con.SW_SHOWNOACTIVATE)
        with self.assertRaisesRegex(v.CaptureInputError,"空白"):
            self.cap._ensure_renderer(self.win)
        self.assertEqual(self.key.call_count,1)

    def test_only_a_focused_search_popup_can_be_dismissed(self):
        focused=self.screen_img.copy()
        focused[[42,69],88:254]=(164,208,98)
        self.cap.check_transfer_header=Mock(side_effect=[
            (True,self.rect,focused,308),(True,self.rect,self.screen_img,308)])
        self.cap._search_popup=Mock(side_effect=[dict(hwnd=8),None])
        self.assertTrue(self.cap.ensure_file_transfer_chat(7)[0])
        self.key.assert_called_once_with(0x1B)
        self.typed.assert_not_called()
        self.click.assert_not_called()

    def test_lost_sidebar_open_can_fall_back_to_verified_search(self):
        self.cap.check_transfer_header=Mock(return_value=(False,self.rect,self.screen_img,308))
        self.cap._transfer_heading=Mock(return_value=False)
        self.cap._find_assistant=Mock(return_value=item("文件传输助手",127,95))
        self.cap._search_label=Mock(return_value=item("搜索",85,46))
        self.cap._search_transfer=Mock(return_value=(True,self.rect,self.screen_img,308))
        self.assertTrue(self.cap.ensure_file_transfer_chat(7)[0])
        self.click.assert_called_once()
        self.cap._search_transfer.assert_called_once()

    def test_no_click_if_rendering_never_resumes_or_user_switches(self):
        self.cap._responds_to_hover = Mock(return_value=False)
        with self.assertRaisesRegex(v.CaptureInputError,"未导入旧画面"):
            self.cap._ensure_renderer(self.win)
        self.assertEqual(self.key.call_count,2)
        self.key.reset_mock()
        self.key.side_effect = lambda *a, **kw: setattr(self.gui, "GetForegroundWindow", lambda: 99)
        with self.assertRaisesRegex(v.CaptureInputError, "离开前台"):
            self.cap._ensure_renderer(self.win)
        self.assertEqual(self.key.call_count,1)
        self.click.assert_not_called()
        self.typed.assert_not_called()

    def test_titlebar_hover_ignores_activity_in_chat(self):
        frame = self.screen_img
        moved = frame.copy()
        moved[100:500,450:740] = 99
        self.grab.side_effect = lambda h:(self.rect,moved)
        self.assertFalse(self.cap._responds_to_hover(7,self.rect,frame,self.layout))
        moved[3:30,660:698] = 185
        self.assertTrue(self.cap._responds_to_hover(7,self.rect,frame,self.layout))

    def test_ambiguous_account_or_recycled_window_refuses_input(self):
        v.enum_wechat_windows.return_value *= 2
        with self.assertRaisesRegex(v.CaptureInputError, "多个微信"):
            self.cap._ensure_renderer(self.win)
        v.enum_wechat_windows.return_value = [dict(self.win,title="微信",pid=83,w=795,h=852)]
        with self.assertRaisesRegex(v.CaptureInputError, "身份"):
            self.cap._ensure_renderer(self.win)
        self.key.assert_not_called()
        self.click.assert_not_called()

    def test_discover_dropped_first_click_delayed_chat_and_header(self):
        self.screen_img = self.screen(False)
        self.cap.check_transfer_header=Mock(return_value=(False,self.rect,self.screen_img,308))
        def respond():
            if self.clock.now>2.7:
                self.screen_img = self.screen()
        self.clock.callback=respond
        self.cap._transfer_heading = lambda *a: self.clock.now>3.6
        self.cap._find_assistant = Mock(return_value=item("文件传输助手",126,95))
        self.assertTrue(self.cap.ensure_file_transfer_chat(7)[0])
        self.assertEqual(self.click.call_count,3)
        self.assertEqual(self.click.call_args_list[0].args,(self.rect[0]+38,self.rect[1]+112))
        self.assertEqual(self.click.call_args_list[2].args,(self.rect[0]+151,self.rect[1]+105))
        self.typed.assert_not_called()

    def test_no_text_input_on_discover_login_or_blank(self):
        for f in (self.screen(False),np.zeros_like(self.screen_img)):
            self.screen_img=f
            with self.assertRaises(v.CaptureInputError):
                self.cap._open_chats(7,self.rect,f)
        self.assertEqual(self.click.call_count,2)
        self.typed.assert_not_called()

    def test_search_requires_focus_and_result_icon(self):
        self.cap.ocr_crop=Mock(return_value=[item("Q搜索",85,43)])
        self.assertTrue(self.cap._search_label(self.screen_img,self.layout))
        self.assertFalse(self.cap._search_focused(self.screen_img,self.layout))
        with self.assertRaisesRegex(v.CaptureInputError, "未输入文字"):
            self.cap._search_transfer(7,self.rect,self.screen_img,self.layout)
        self.typed.assert_not_called()
        self.screen_img[[42,69],88:254]=(164,208,98)
        self.assertTrue(self.cap._search_focused(self.screen_img,self.layout))
        self.assertIsNone(self.cap._assistant_row([item("文件传输助手",120,98)], self.screen_img,68,1))
        self.key.assert_not_called()

    def test_search_window_reflows_before_click(self):
        focused = self.screen_img.copy()
        focused[[42,69],88:254] = (164,208,98)
        def popup(y):
            img = np.full((y+150,368,3),250,np.uint8)
            cv2.circle(img,(54,y),17,(100,180,20),-1)
            return img
        small, large = popup(72), popup(274)
        def bounds(frame):
            return (45,61,413,61+frame.shape[0])
        self.cap._search_popup = lambda *args: dict(hwnd=8,rect=bounds(small if not used else large))
        self.cap._search_label = Mock(return_value=item("Q搜索",85,46))
        used=[]
        def read(h):
            if h==7:
                return self.rect,focused
            frame=large if used else small
            used.append(1)
            return bounds(frame),frame
        self.grab.side_effect = read
        self.cap.ocr_crop=lambda img,x0,y0:[item("功能",34,y0+10),item("文件传输助手",79,y0+57)]
        self.cap._wait_transfer=Mock(return_value=True)
        self.assertTrue(self.cap._search_transfer(7,self.rect,focused,self.layout))
        self.typed.assert_called_once_with("文件传输助手",7)
        self.click.assert_called_once_with(45+104,61+274,owner=(7,8))
        self.key.assert_not_called()

    def test_search_rejects_message_or_similar_name_even_with_icon(self):
        g=np.full((480,368,3),250,np.uint8)
        cv2.circle(g,(54,72),17,(100,180,20),-1)
        for group,name in [("聊天记录","文件传输助手"),("联系人","文件传输助手"),("功能","文件传输助手测试")]:
            self.cap.ocr_crop=Mock(return_value=[item(group,35,15),item(name,79,62)])
            self.assertIsNone(self.cap._find_assistant(g,self.layout,popup=True))
        self.click.assert_not_called()

    def test_after_scroll_and_during_ocr_check_the_active_chat(self):
        self.cap._transfer_heading=Mock(return_value=False)
        with self.assertRaisesRegex(v.CaptureInputError,"会话"):
            self.cap._require_transfer_frame(7,self.rect,self.screen_img,308)
        self.cap._transfer_heading=Mock(return_value=True)
        with self.assertRaisesRegex(v.CaptureInputError,"分栏"):
            self.cap._require_transfer_frame(7,self.rect,self.screen_img,382)
        self.gui.GetForegroundWindow=lambda:15
        with self.assertRaisesRegex(v.CaptureInputError,"前台"):
            self.cap._require_transfer_frame(7,self.rect,self.screen_img,308)


class Transfer(unittest.TestCase):
    def test_repeated_record_stem_cut_requires_matching_full_bytes(self):
        visible="课"*20+"稿.docx"
        clipped="课"*20+".docx"
        record,_=self.mirrored(clipped)
        # No guessing from a prefix.
        self.assertEqual(v.find_all_local_wechat_files(visible,1024/1048576),[])
        original=self.received/visible
        original.write_bytes(record.read_bytes())
        a=v.find_all_local_wechat_files(visible,1024/1048576)
        self.assertEqual(len(a),2)
        result=self.collect([card(visible,False)])
        self.assertTrue(result["ok"])
        self.assertEqual([x["name"] for x in result["files"]],[visible])
        self.assertEqual(Path(result["files"][0]["path"]).read_bytes(),record.read_bytes())

    def test_short_record_cannot_substitute_different_revision_same_length(self):
        visible="A"+"文"*20+"终稿.docx"
        clipped="A"+"文"*19+".docx"
        self.mirrored(clipped)
        (self.received/visible).write_bytes(b"b"*1024)
        self.assertFalse(self.collect([card(visible,False)])["ok"])
        self.assertFalse(self.cap.captured_files)

    def test_fresh_alias_after_click_needs_old_witness_and_stability(self):
        visible="图"*20+"B.docx"
        (self.received/visible).write_bytes(b"x"*1024)
        new=self.root/"msg/attach/chat/month/Rec/new/F/3"/("图"*20+".docx")
        def receive():
            if self.clock.now >= .5 and not new.exists():
                new.parent.mkdir(parents=True,exist_ok=True)
                new.write_bytes(b"x"*1024)
        self.clock.callback=receive
        v.grab_window_painted.return_value=(self.rect,None)
        result=self.collect([card(visible)])
        self.assertTrue(result['ok'],result.get('warning'))
        self.assertTrue(new.samefile(result['files'][0]['path']))
        self.assertEqual(result['files'][0]['name'],visible)

    def test_separate_video_slots_require_identical_bytes(self):
        first=self.received/"v1.mp4"
        duplicate=self.received/"v2.mp4"
        first.write_bytes(b"123")
        duplicate.write_bytes(first.read_bytes())
        files={first:(3,1,2,1,1),duplicate:(3,3,4,1,2)}
        with patch.object(v,"matches_video",return_value=True):
            self.assertIn(v.selected_video(None,5,files),files)
            duplicate.write_bytes(b"124")
            self.assertIsNone(v.selected_video(None,5,files))

    def record_frame(self, button="arrow"):
        frame=np.full((728,576,3),250,np.uint8)
        tile=frame[257:396,80:327]
        tile[:] = (235,238,239)
        cv2.rectangle(tile,(1,1),(245,137),(160,166,197),1)
        cv2.circle(tile,(123,69),17,(60,60,60),-1)
        if button=="arrow":
            cv2.rectangle(tile,(122,60),(123,69),(255,255,255),-1)
            cv2.fillConvexPoly(tile,np.array([(117,69),(128,69),(123,75)]),(255,255,255))
        else:
            cv2.fillConvexPoly(tile,np.array([(119,61),(119,77),(131,69)]),(255,255,255))
        clock=item("1:41",294,374)
        clock.update(x2=321,cx=307,w=27)
        rows=[item("甲",80,239),item("2026年1月1日 11:18",411,238),clock]
        bubble=dict(x1=80,y1=257,x2=327,y2=396,cx=203,cy=326,w=247,h=139)
        return frame,rows,bubble

    def test_duration_does_not_split_an_album_video(self):
        frame,rows,bubble=self.record_frame()
        self.assertEqual(v.record_duration(bubble,rows),101)
        self.assertIsNone(v.record_duration(bubble,rows[:2]))
        found=self.cap.detect_visual_image_bubbles(frame,(60,74,556,714),rows)
        self.assertEqual(len(found),1)
        self.assertGreaterEqual(found[0]["y2"],394)
        self.assertTrue(v.record_download_arrow(frame[257:396,80:327]))
        play,_,_=self.record_frame("play")
        self.assertFalse(v.record_download_arrow(play[257:396,80:327]))

    def test_record_video_trigger_only_download_and_validate_fresh_file(self):
        frame,rows,bubble=self.record_frame()
        self.set_frame(frame)
        self.cap.record_expects_video=True
        out=self.root/"selected.mp4"
        out.write_bytes(b"verified bytes")
        meta=out.stat()
        after={out:(meta.st_size,meta.st_mtime_ns,meta.st_ctime_ns,meta.st_dev,meta.st_ino)}
        self.cap.detect_visual_image_bubbles=Mock(return_value=[bubble])
        self.cap.copy_record_image=Mock(side_effect=AssertionError("not a photo"))
        with patch.object(v,"record_video_snapshot",side_effect=[{},{},after,after]), \
             patch.object(v,"matches_video",return_value=True) as verify,patch.object(v,"send_click")as click:
            shots,_=self.cap.handle_page_media_and_files(7,self.rect,frame,rows,0,set(),[])
        self.assertEqual(shots[0]["seconds"],101)
        click.assert_called_once_with(self.rect[0]+203,self.rect[1]+326,owner=7)
        self.assertEqual(verify.call_count,1)
        self.assertEqual(verify.call_args.args[-1],101)
        self.assertEqual(len(self.cap.captured_files),1)
        self.assertTrue(self.cap.captured_files[0]["name"].endswith(".mp4"))

    def test_record_video_no_play_click_and_no_old_download_after_change(self):
        frame,rows,bubble=self.record_frame()
        play,_,_=self.record_frame("play")
        self.set_frame(play)
        with patch.object(v,"record_video_snapshot",return_value={}),patch.object(v,"send_click")as click:
            self.assertFalse(self.cap.capture_record_video(7,self.rect,play,bubble,101))
            self.assertFalse(self.cap.capture_record_video(7,self.rect,frame,bubble,101))
            self.assertFalse(self.cap.capture_record_video(7,self.rect,frame,bubble,None))
            click.assert_not_called()
        self.set_frame(frame)
        with patch.object(v,"record_video_snapshot",return_value={Path("stale.mp4"):(12,1,2,1,3)}), \
             patch.object(v,"matches_video",side_effect=AssertionError("stale candidate")), \
             patch.object(v,"send_click")as click:
            self.assertFalse(self.cap.capture_record_video(7,self.rect,frame,bubble,101))
            self.assertEqual(click.call_count,1)

    def test_transient_overlay_waits_for_original_pixels_and_sends_once(self):
        pixels=(self.rect,self.image.copy())
        pixels[1][70:88,10:60]=15
        self.simulate_pointer([(55,60)],[pixels,pixels])
        v.wg.WindowFromPoint=lambda point:99 if self.clock.now<.3 else 7
        v.wg.GetAncestor=lambda h,mode:h
        v.send_click(55,60,owner=7)
        self.assertGreaterEqual(self.clock.now,.4)
        self.driver.SendInput.assert_called_once()
        self.driver.SetCursorPos.assert_called_once()

    def test_occlusion_cannot_redirect_click_to_a_different_card(self):
        before=self.image.copy()
        before[10:45,60:88]=45
        self.simulate_pointer([],[(self.rect,before),(self.rect,self.image)])
        v.wg.GetForegroundWindow=lambda:55 if self.clock.now<.2 else 7
        with self.assertRaises(v.CaptureInputError):
            v.send_click(55,60,owner=7)
        self.driver.SendInput.assert_not_called()
        self.driver.SetCursorPos.assert_not_called()

    def test_persistent_overlay_never_clicked(self):
        self.simulate_pointer([],[(self.rect,self.image)])
        v.wg.GetAncestor=lambda h,mode:99
        with self.assertRaises(v.CaptureInputError):
            v.send_click(55,60,owner=7)
        self.assertTrue(2.9<=self.clock.now<3.2)
        self.driver.SendInput.assert_not_called()
        self.driver.SetCursorPos.assert_not_called()

    def test_menu_hit_requires_linked_wechat_process_and_foreground(self):
        v.wg.WindowFromPoint=lambda pt:11
        v.wg.GetAncestor=lambda h,mode:h
        for pid,active,valid in [(1,7,True),(1,11,True),(2,7,False),(1,23,False)]:
            v.wg.GetForegroundWindow=lambda:active
            with patch.object(v,"wp",SimpleNamespace(GetWindowThreadProcessId=lambda h:(0,1 if h==7 else pid))):
                self.assertEqual(v._pointer_target((4,5),(7,11)),valid)

    def test_wechat_raw_pair_requires_more_than_same_intro(self):
        stem = "0123456789abcdef"*2
        regular = self.received/(stem + ".mp4")
        raw = self.received/(stem + "_raw.mp4")
        other = self.received/"alternative.mp4"
        for p in (regular, raw, other):
            p.write_bytes(b"fixture")
        frame = np.random.default_rng(29).integers(0,255,(80,128,3),dtype=np.uint8)
        class Movie:
            def __init__(self,path):
                self.original = Path(path)==raw
                self.i = 0
            def get(self,k):
                return 30 if k==cv2.CAP_PROP_FPS else 2044
            def set(self,k,i):
                self.i = i
                return True
            def read(self):
                if self.original and mismatch and self.i>500:
                    return True,255-frame
                return True,frame
            def release(self):
                pass
        files={raw:(12,1,1,1,1),regular:(13,2,2,1,2)}
        with patch.object(v,"matches_video",return_value=True),patch.object(v.cv2,"VideoCapture",Movie):
            mismatch=False
            self.assertEqual(v.selected_video(frame,68,files),raw)
            self.assertEqual(v.selected_video(frame,68,dict(reversed(list(files.items())))),raw)
            mismatch=True
            self.assertIsNone(v.selected_video(frame,68,files))
            mismatch=False
            self.assertIsNone(v.selected_video(frame,68,{**files,other:(14,2,2,1,3)}))
            self.assertIsNone(v.selected_video(frame,68,{raw:files[raw],other:files[regular]}))

    def setUp(self):
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.root = Path(root.name)
        self.received = self.root / "msg/file/example"
        self.received.mkdir(parents=True)
        self.clock = Clock()
        self.rect = (15, 21, 591, 749)
        self.image = np.full((728, 576, 3), 250, dtype=np.uint8)
        self.items = [item("Alice", 87, 122), item("10:30", 442, 122)]
        for attr, value in dict(get_wechat_account_dirs=lambda: [self.root],
                                force_foreground=Mock(return_value=True), emit_progress=Mock(),
                                wg=SimpleNamespace(IsWindow=lambda h: True, GetForegroundWindow=lambda: 7,
                                                   GetWindowText=lambda h: "Example"),
                                time=self.clock, send_wheel=Mock(), grab_window_painted=Mock(),
                                RapidOCR=Mock()).items():
            p = patch.object(v, attr, value)
            p.start()
            self.addCleanup(p.stop)
        self.cap = v.VisualWeChatCapturer(SimpleNamespace(inbox_dir=str(self.root / "stage"),
            selection="record", target_keyword="", capture_screenshots=False,
            max_pages=4, max_nested_depth=2, max_nested_cards=3))
        self.cap.try_right_click_copy = Mock(return_value=False)
        self.cap.try_right_click_copy_text = Mock(return_value="")
        self.cap._trigger_file_card_download = Mock(return_value=("started", None))
        self.cap.result["ok"] = True

    def collect(self, cards):
        self.cap.download_and_capture_file_cards_batch(7, self.rect, cards, (60, 74, 556, 714))
        return self.cap.finalize_result("record")

    def mirrored(self, name="2.1 示例.docx", data=b"x"*1024, slot="2"):
        dest = self.received / name
        dest.write_bytes(data)
        record = self.root / "msg/attach/chat/month/Rec/record/F" / slot / name
        record.parent.mkdir(exist_ok=True, parents=True)
        record.hardlink_to(dest)
        temp = self.root / "cache/month/Message/chat/RecTmp/current/Temp" / slot
        temp.parent.mkdir(exist_ok=True, parents=True)
        return record, temp

    def test_sparse_chat_still_paints(self):
        # Small amounts of actual text in a big window, far below 1.2% ink.
        frame = np.full((909,718,3),250,np.uint8)
        cv2.putText(frame,"A   12:15",(100,138),cv2.FONT_HERSHEY_SIMPLEX,.6,(95,95,95))
        cv2.putText(frame,"OK",(100,179),cv2.FONT_HERSHEY_SIMPLEX,.6,(22,22,22))
        self.assertLess(np.mean(frame[80:-24,55:-24,0]<230),.012)
        with patch.object(v,"grab_window",return_value=(self.rect,frame)), \
             patch.object(v,"grab_window_painted",self.grab_painted):
            rect, pixels = self.cap.wait_popup_rendered(7)
        self.assertEqual(rect,self.rect)
        self.assertIsNotNone(pixels)

    def test_downloaded_unique_archive_with_latin_spaces(self):
        original = self.received / "示例-U4-B Talk 讲稿.zip"
        original.write_bytes(b"a"*1024)
        result = self.collect([card("示例-U4-BTalk讲稿.zip", False)])
        self.assertTrue(result["ok"],result["warning"])
        self.assertEqual([f["name"] for f in result["files"]],[original.name])

    def test_new_archive_with_latin_spaces(self):
        original = self.received / "示例-U4-B Talk 讲稿.zip"
        def receive():
            if not original.exists():
                original.write_bytes(b"a"*1024)
        self.clock.callback = receive
        v.grab_window_painted.return_value=(self.rect,None)
        result = self.collect([card("示例-U4-BTalk讲稿.zip")])
        self.assertTrue(result["ok"],result["warning"])
        self.assertEqual([f["name"] for f in result["files"]],[original.name])

    def test_exact_and_collapsed_archive_candidates_are_ambiguous(self):
        for i,name in enumerate(["Project-Talk Notes.zip","Project-TalkNotes.zip"]):
            (self.received/name).write_bytes(bytes([i])*1024)
        result = self.collect([card("Project-TalkNotes.zip", False)])
        self.assertFalse(result["ok"])
        self.assertEqual(result["files"],[])

    def test_sparse_paints_across_themes_and_sizes(self):
        for h,w in ((448,320),(728,576),(909,718),(1300,1180),(1600,2600)):
            for bg,ink in ((255,30),(28,183)):
                with self.subTest(size=(w,h),theme=bg):
                    frame = np.full((h,w,3),bg,np.uint8)
                    cv2.putText(frame,"OK",(89,128),cv2.FONT_HERSHEY_SIMPLEX,
                                .6,(ink,)*3,1,cv2.LINE_AA)
                    self.assertTrue(v._painted_body(frame[80:-24,55:-24]))
                    with patch.object(v,"grab_window",return_value=(self.rect,frame)):
                        _,out=self.grab_painted(7,retries=1)
                    self.assertIsNotNone(out)

    def test_tinted_blank_frame_and_divider_are_not_text(self):
        frame = self.image.copy()
        frame[:] = (19,26,32)
        self.assertFalse(v._painted_body(frame))
        with patch.object(v,"grab_window",return_value=(self.rect,frame)):
            self.assertEqual(self.grab_painted(7,retries=1),(None,None))
        cv2.line(frame,(60,240),(541,240),(130,130,130),1)
        self.assertFalse(v._painted_body(frame))
        with patch.object(v,"grab_window",return_value=(self.rect,frame)):
            self.assertEqual(self.cap.wait_popup_rendered(7,timeout=.7),(None,None))

    def test_one_painted_frame_cannot_confirm_popup(self):
        shown = self.image.copy()
        cv2.putText(shown,"short",(98,142),cv2.FONT_HERSHEY_SIMPLEX,.6,(75,75,75))
        shots = [(self.rect,None),(self.rect,shown),(self.rect,self.image),
                 (self.rect,shown),(self.rect,shown)]
        with patch.object(v,"grab_window",side_effect=shots) as grab:
            _,result=self.cap.wait_popup_rendered(7)
            self.assertIs(result,shown)
            self.assertEqual(grab.call_count,5)

    def test_losing_focus_while_painting_does_not_scroll(self):
        shown = self.image.copy()
        cv2.putText(shown,"abc",(98,142),cv2.FONT_HERSHEY_SIMPLEX,.6,(75,75,75))
        v.wg.GetForegroundWindow=Mock(side_effect=[7,7,99,99])
        with patch.object(v,"grab_window",return_value=(self.rect,shown)):
            _,result=self.cap.wait_popup_rendered(7)
            self.assertIsNone(result)
            self.assertTrue(self.cap.result["incomplete"])
            v.send_wheel.assert_not_called()

    def test_space_folding_requires_size_and_preserves_versions(self):
        rec,_=self.mirrored("Book 6-U3-B Talk 讲稿.zip")
        for wrong in ("Book6-U3-BTalk讲稿.pptx", "Book6-U3-BTalk讲稿V2.zip",
                      "Book6-U4-BTalk讲稿.zip", "Book6-U3-BTalk讲稿(1).zip"):
            self.assertEqual(v.find_all_local_wechat_files(wrong,1024/1048576),[])
        name="Book6-U3-BTalk讲稿.zip"
        self.assertEqual(v.find_all_local_wechat_files(name,-1),[])
        self.assertEqual(v.find_all_local_wechat_files(name,2048/1048576),[])
        self.assertEqual([p for _,_,p in v.find_all_local_wechat_files(name,1024/1048576)],[rec])
        self.assertFalse(v._card_name_matches("Example 12 34.zip","Example1234.zip",1))

    def test_latin_spaces_on_repeat_download_need_a_matching_write(self):
        rec,tmp = self.mirrored("U1-Talk Notes.zip")
        v.grab_window_painted.return_value = (self.rect,None)
        def receive():
            if self.clock.now>1 and not tmp.exists():
                tmp.write_bytes(rec.read_bytes())
        self.clock.callback = receive
        result=self.collect([card("U1-TalkNotes.zip")])
        self.assertTrue(result["ok"],result["warning"])
        self.assertEqual([f["name"] for f in result["files"]],[rec.name])
        self.cap._trigger_file_card_download.assert_called_once()

    def test_space_alias_of_a_stale_file_alone_is_never_a_download(self):
        self.mirrored("U1-Study Guide.zip")
        v.grab_window_painted.return_value = (self.rect,None)
        result=self.collect([card("U1-StudyGuide.zip")])
        self.assertTrue(result["incomplete"])
        self.assertEqual(result["files"],[])

    def test_sparse_second_child_and_split_archive_name_end_to_end(self):
        # A parent with two distinct cards of the same title. The first contains
        # a wrapped file, the second is almost entirely white. The only external
        # inputs are synthetic frames, OCR results and window events.
        archive = self.received/"示例-U4-B Talk 讲稿.zip"
        archive.write_bytes(b"a"*1024)
        pages = {
            7:self.items+[item("小组的聊天记录",115,162),item("A: [文件]",115,188),item("聊天记录",115,233),
                          item("Bob",87,335),item("10:31",442,335),item("小组的聊天记录",115,378),
                          item("B: OK",115,402),item("聊天记录",115,432)],
            8:self.items+[item("示例-U4-BTalk",110,164),item("讲稿.zip",110,189),item("1 KB",110,219)],
            9:self.items+[item("OK",99,165)]
        }
        frames={}
        for h,rows in pages.items():
            frame=self.image.copy()
            for i,row in enumerate(rows):
                cv2.putText(frame,"M"+str(i),(row["x1"],row["y2"]-3),
                            cv2.FONT_HERSHEY_SIMPLEX,.48,(35,35,35))
            frames[h]=frame
        focus=[7]
        hits=[]
        def tap(x,y,owner):
            self.assertEqual(owner,7)
            hits.append(8 if y<340 else 9)
            focus[0]=hits[-1]
        def close(hwnd,*args):
            self.assertEqual(hwnd,focus[0])
            focus[0]=7
        v.wg.GetWindowText=lambda h:"小组的聊天记录" if h!=7 else "外层的聊天记录"
        v.wg.GetForegroundWindow=lambda:focus[0]
        v.wg.PostMessage=close
        v.wg.GetWindowRect=lambda h:self.rect
        v.wg.GetClassName=lambda h:"QtWindowIcon"
        self.cap.ocr_crop=lambda *a,**kw:[dict(r) for r in pages[focus[0]]]
        self.cap.detect_visual_image_bubbles=Mock(return_value=[])
        with patch.multiple(v, wp=SimpleNamespace(GetWindowThreadProcessId=lambda h:(0,1)),
                            send_click=tap, grab_window=lambda h:(self.rect,frames[h]),
                            grab_window_painted=self.grab_painted,
                            enum_wechat_windows=lambda:[dict(hwnd=7,pid=1)]):
            _,text=self.cap.capture_record_popup(7)
        self.assertFalse(self.cap.result["incomplete"],self.cap.result["warning"])
        self.assertEqual(hits,[8,9])
        self.assertEqual(text.count("【嵌套记录"),2)
        self.assertIn("\nOK",text)
        self.assertEqual([f["name"] for f in self.cap.captured_files],[archive.name])

    def test_arrival_after_the_received_badge_is_detected_in_one_batch(self):
        cards=[card("Sample"+str(i)+"TalkNotes.zip",False) for i in range(3)]
        def receive():
            for i in range(3):
                p = self.received / ("Sample"+str(i)+" Talk\u00a0Notes.zip")
                if not p.exists() and self.clock.now >= .1+i*.25:
                    p.write_bytes(bytes([i])*1024)
        self.clock.callback = receive
        with patch.object(v,"scan_wechat_files",wraps=v.scan_wechat_files) as scan:
            result=self.collect(cards)
        self.assertTrue(result["ok"],result["warning"])
        self.assertEqual([Path(f["path"]).read_bytes() for f in result["files"]],
                         [bytes([i])*1024 for i in range(3)])
        self.assertLessEqual(scan.call_count,5)
        self.cap._trigger_file_card_download.assert_not_called()

    def test_late_duplicate_during_disk_recheck_is_not_imported(self):
        self.mirrored("Notes Class.zip")
        def receive():
            extra=self.received/"NotesClass.zip"
            if not extra.exists():
                extra.write_bytes(b"b"*1024)
        self.clock.callback=receive
        result=self.collect([card("NotesClass.zip",False)])
        self.assertTrue(result["incomplete"])
        self.assertIn("多个",result["warning"])
        self.assertFalse(result["files"])
        self.assertIsNone(v.find_local_wechat_file("NotesClass.zip",1024/1048576))

    def test_transient_lock_during_verified_disk_copy(self):
        self.mirrored("Class Notes.zip")
        original=self.cap.add_captured_file
        def copy(*args,**kw):
            if self.clock.now < .4:
                raise PermissionError("busy")
            return original(*args,**kw)
        self.cap.add_captured_file=copy
        result=self.collect([card("ClassNotes.zip",False)])
        self.assertTrue(result["ok"],result["warning"])
        self.assertEqual(len(result["files"]),1)

    def test_number_word_gaps_on_a_wrapped_presentation(self):
        rec, _ = self.mirrored("Unit 2 Lesson 5示例.pptx")
        result = self.collect([card("Unit 2Lesson5示例.pptx",False)])
        self.assertTrue(result["ok"])
        self.assertEqual([f["name"] for f in result["files"]],[rec.name])
        self.assertFalse(v._file_name_matches("Unit 2 Lesson 5示例.pptx","Unit 2Lesson6示例.pptx"))
        self.assertFalse(v._file_name_matches("A B 3.pdf","AB3.pdf"))
        self.assertFalse(v._file_name_matches("B 1 3.pdf","B13.pdf"))
        self.assertFalse(v._file_name_matches("A-1.pdf","A1.pdf"))

    def test_ambiguous_spacing_is_not_a_unique_download(self):
        self.mirrored("Example 4 Part 2.pdf",slot="1")
        self.mirrored("Example4 Part2.pdf",data=b"z"*1024,slot="2")
        result = self.collect([card("Example4Part2.pdf",False)])
        self.assertTrue(result["incomplete"])
        self.assertFalse(result["files"])

    def test_blank_overlap_at_tail_checks_the_previous_message(self):
        image = self.image.copy()
        cv2.rectangle(image,(92,192),(348,370),(10,50,90),-1)
        self.cap.ocr_crop = Mock(return_value=self.items+[item("end",98,154)])
        def painted(hwnd, body_box, **kw):
            x,y,r,b = body_box
            return (self.rect,image) if v.pixel_std(image[y:b,x:r]) >= 2 else (None,None)
        v.grab_window_painted.side_effect = painted
        _, rows = self.cap.settle_record_page(7,self.rect,image,[],633,714,timeout=1)
        self.assertTrue(rows)
        self.assertFalse(self.cap.result["incomplete"])
        self.assertEqual(self.cap.ocr_crop.call_count,1)

    def test_blank_overlap_must_not_hide_pending_attachment(self):
        image = self.image.copy()
        cv2.rectangle(image,(92,192),(348,370),(10,50,90),-1)
        self.cap.ocr_crop = Mock(return_value=self.items+[item("Bob",87,430),item("10:31",442,430)])
        self.set_frame(image)
        _, rows = self.cap.settle_record_page(7,self.rect,image,[],633,714,timeout=1)
        self.assertEqual(rows,[])
        self.assertTrue(self.cap.result["incomplete"])

    def prepare_popup(self, existing=False, label="甲的聊天记录", pid=1):
        self.owner = 7
        self.focus = self.owner
        self.title = label
        self.popup_pid = pid
        self.click = Mock()
        self.history = [dict(hwnd=7,pid=1)] + ([dict(hwnd=8,pid=1)] if existing else [])
        self.live = self.image.copy()
        cv2.rectangle(self.live,(126,227),(159,246),(60,40,30),-1)
        self.set_frame(self.live)
        self.card = dict(text="甲的聊天记录\n甲: sample text\n聊天记录",
                         lines=[item("甲的聊天记录",105,210),item("甲: sample text",110,240),item("聊天记录",110,270)],
                         x1=105,y1=210,x2=165,y2=290,click_x=140,click_y=245,is_merged=True)
        self.cap.args.recent_count=6
        self.cap.args.selection="latest"
        v.wg.GetWindowText = lambda h:self.title
        v.wg.GetForegroundWindow = lambda:self.focus
        v.wg.GetClassName = lambda h:"QtWindowIcon"
        v.wg.GetWindowRect = lambda h:self.rect
        v.wg.PostMessage = Mock()
        patches = patch.multiple(v,wp=SimpleNamespace(GetWindowThreadProcessId=lambda h:(0,1 if h==7 else self.popup_pid)),
                                 send_click=self.click,enum_wechat_windows=lambda:self.history)
        patches.start()
        self.addCleanup(patches.stop)
        self.start = self.clock.now
        self.clock.callback = lambda:setattr(self,"focus",8) if self.clock.now > self.start+.1 else None

    def open_card(self, nested=False):
        return self.cap.open_record_card(7,self.rect,self.live,self.card,nested=nested)

    def short_card(self, existing=True):
        self.prepare_popup(existing=existing,label="甲和乙")
        self.card["lines"]=[item("甲和乙的聊天记录",105,210),item("甲：[聊天记录]",110,228),
                            item("乙: 上下，两册",110,245),item("乙：按周整理好",110,260),
                            item("聊天记录",110,270)]
        self.card["text"]="\n".join(row["text"] for row in self.card["lines"])
        self.preview=[item("乙",80,110),item("2026年1月2日 10:20",408,110),
                      item("上下两册",82,130),item("乙",80,205),
                      item("2026年1月2日 10:21",408,205),item("按周整理好",82,235)]
        self.cap.ocr_crop=Mock(return_value=self.preview)
        self.cap.scroll_region_to_edge=Mock(return_value=self.live)

    def test_short_record_caption_needs_preview(self):
        self.short_card(existing=False)
        popup=self.open_card()
        self.assertTrue(popup,self.cap.result["warning"])
        self.assertFalse(popup["reused"])
        self.assertEqual(self.click.call_count,1)

    def test_short_caption_reused_from_bottom_preserves_existing_window(self):
        self.short_card()
        self.cap.ocr_crop.side_effect=[self.preview[:2]+[item("末行",80,138)],self.preview]
        self.cap.scroll_region_to_edge.return_value=self.live.copy()
        self.cap.scroll_region_to_edge.return_value[125:135,70:110]=25
        popup=self.open_card()
        self.assertTrue(popup,self.cap.result["warning"])
        self.assertTrue(popup["reused"])
        self.cap.release_record(popup)
        v.wg.PostMessage.assert_not_called()
        self.assertEqual(self.click.call_count,1)
        self.cap.scroll_region_to_edge.assert_called_once()

    def test_short_caption_wrong_body_or_another_conversation_is_rejected(self):
        self.short_card()
        self.cap.ocr_crop.return_value=self.preview[:2]+[item("不同消息",80,138)]
        self.assertIsNone(self.open_card())
        self.assertTrue(self.cap.result["incomplete"])
        self.assertEqual(self.click.call_count,1)
        v.wg.PostMessage.assert_not_called()

    def test_plain_title_can_be_verified_by_rescanning_only_the_same_stable_body(self):
        self.short_card()
        self.focus=8
        identity=(1,self.title)
        def zoom(r):
            return dict(r, **{k:2*(r[k]-(60 if k.startswith("x") or k=="cx" else 74))
                               for k in ("x1","x2","cx","y1","y2","cy")}, w=2*r["w"], h=2*r["h"])
        self.cap.ocr_crop=Mock(return_value=[zoom(r) for r in self.preview])
        with patch.object(v,"grab_window",return_value=(self.rect,self.live)) as grab:
            self.assertTrue(self.cap._verify_small_record_text(8,identity,self.rect,self.live,self.card,"plain"))
            self.assertEqual(self.cap.ocr_crop.call_args.args[0].shape[:2],(1280,1012))
            other=self.live.copy()
            other[140:170,120:145]=0
            grab.return_value=(self.rect,other)
            self.assertFalse(self.cap._verify_small_record_text(8,identity,self.rect,self.live,self.card,"plain"))
            self.focus=7
            self.assertFalse(self.cap._verify_small_record_text(8,identity,self.rect,self.live,self.card,"plain"))
            self.assertEqual(self.cap.ocr_crop.call_count,2)
            self.click.assert_not_called()

    def test_short_caption_same_name_as_normal_chat_is_insufficient(self):
        self.short_card()
        self.cap.ocr_crop.return_value=[item("上下两册",110,125),item("按周整理好",110,145)]
        self.assertIsNone(self.open_card())
        self.cap.scroll_region_to_edge.assert_not_called()
        v.wg.PostMessage.assert_not_called()

    def test_short_caption_mismatch_and_foreign_pid_never_read(self):
        self.short_card()
        for label,pid in [("甲和乙",2),("甲",1),("甲和丙",1),("设置",1),("微信",1)]:
            self.focus,self.title,self.popup_pid=7,label,pid
            self.assertIsNone(self.open_card())
        self.cap.ocr_crop.assert_not_called()
        self.cap.scroll_region_to_edge.assert_not_called()
        v.wg.PostMessage.assert_not_called()

    def simulate_pointer(self, coords, patches, idle=.95):
        v.wg.GetAncestor=lambda hwnd,mode:7
        v.wg.WindowFromPoint=lambda pt:7
        v.wg.GetClassName=lambda h:"WeChatMainWndForPC"
        self.driver=Mock()
        self.driver.SetCursorPos.return_value=1
        self.driver.SendInput.return_value=2
        pieces=[patch.object(v.ctypes.windll,"user32",self.driver),
                patch.object(v.wa,"GetCursorPos",side_effect=coords),
                patch.object(v,"idle_time",return_value=idle),
                patch.object(v,"_target_patch",side_effect=patches)]
        for change in pieces:
            change.start()
            self.addCleanup(change.stop)

    def test_mouse_motion_is_recoverable_on_same_patch_before_click(self):
        part=(self.rect,self.image.copy())
        part[1][120:130,100:160]=20
        self.simulate_pointer([(0,10),(55,60)],[part,part])
        v.send_click(55,60,owner=7)
        self.assertEqual(self.driver.SetCursorPos.call_count,2)
        self.assertEqual(self.driver.SendInput.call_count,1)

    def test_moved_content_never_gets_a_second_mouse_move(self):
        im=self.image.copy()
        im[120:130,100:160]=20
        self.simulate_pointer([(5,6)],[(self.rect,im),(self.rect,self.image)])
        with self.assertRaises(v.CaptureInputError):
            v.send_click(55,60,owner=7)
        self.assertEqual(self.driver.SetCursorPos.call_count,1)
        self.driver.SendInput.assert_not_called()

    def test_mouse_in_use_does_not_get_overridden(self):
        self.simulate_pointer([(5,6)],[(self.rect,self.image)],idle=.1)
        with self.assertRaises(v.CaptureInputError):
            v.send_click(55,60,owner=7)
        self.assertLess(self.clock.now,5.3)
        self.assertEqual(self.driver.SetCursorPos.call_count,1)
        self.driver.SendInput.assert_not_called()

    wheel = staticmethod(v.send_wheel)

    def test_wheel_focus_loss_stops_before_second_step(self):
        self.simulate_pointer([(55,60)],[])
        self.driver.SendInput.return_value=1
        v.wg.GetForegroundWindow=Mock(side_effect=[7,7,7,8])
        with self.assertRaises(v.CaptureInputError):
            self.wheel(55,60,-120,steps=4,owner=7)
        self.assertEqual(self.driver.SendInput.call_count,1)

    def test_initial_focus_settles_without_a_second_click(self):
        def return_focus():
            if self.clock.now >= .5:
                v.wg.GetForegroundWindow=lambda:7
        self.clock.callback=return_focus
        v.wg.GetForegroundWindow=lambda:6
        v.force_foreground.return_value=False
        self.cap.check_transfer_header=Mock(return_value=(True,self.rect,self.image,30))
        with patch.object(v,"idle_time",return_value=0),patch.object(v,"send_click")as tap:
            self.assertTrue(self.cap.ensure_file_transfer_chat(7)[0])
        tap.assert_not_called()
        self.assertEqual(v.force_foreground.call_count,1)

    def picture_card(self, existing):
        self.prepare_popup(existing=existing,label="甲的聊天记录")
        self.card["lines"]=[item("的聊天记录",105,201)] + [
            item("：[图片]",110,221+i*14) for i in range(4)] + [item("聊天记录",110,281)]
        self.cap.ocr_crop=Mock(return_value=[item("12月3日 11:17",423,109),item("12月3日 11:19",423,375),
                                           item("12月3日 11:20",423,641)])
        self.cap.detect_visual_image_bubbles=Mock(return_value=[dict(cy=235),dict(cy=500)])

    def test_picture_only_nested_title_lost_sender(self):
        self.picture_card(existing=False)
        self.assertIsNotNone(self.open_card(nested=True),self.cap.result["warning"])
        self.assertEqual(self.click.call_count,1)

    def test_picture_only_window_reused_with_matching_parent(self):
        self.picture_card(existing=True)
        popup = self.open_card(nested=True)
        self.assertTrue(popup,self.cap.result["warning"])
        self.cap.release_record(popup)
        v.wg.PostMessage.assert_not_called()
        self.assertEqual(self.click.call_count,1)

    def test_picture_only_missing_title_must_be_nested_and_same_parent(self):
        self.picture_card(existing=True)
        self.assertIsNone(self.open_card())
        self.focus=7
        v.wg.GetWindowText=lambda h: "乙的聊天记录" if h==7 else self.title
        self.assertIsNone(self.open_card(nested=True))
        self.cap.ocr_crop.assert_not_called()

    def test_picture_preview_requires_distinct_timestamps(self):
        self.picture_card(existing=True)
        self.cap.detect_visual_image_bubbles.return_value=[dict(cy=231),dict(cy=235)]
        self.assertIsNone(self.open_card(nested=True))
        self.assertTrue(self.cap.result["incomplete"])
        v.wg.PostMessage.assert_not_called()

    def test_legacy_host_keeps_ten_originals_and_a_complete_batch_index(self):
        import json
        for n in range(17):
            f=self.received / f"第 {n} 张.jpg"
            f.write_bytes(bytes([n])*1024)
            self.assertTrue(self.cap.add_captured_file(f))
        with patch.dict(v.os.environ,{"CANTOR_WECHAT_DIRECT_FILES":"0"}):
            result=self.cap.finalize_result("latest")
        self.assertTrue(result["ok"],result.get("warning"))
        self.assertEqual(len(result["files"]),10)
        path=Path(result["files"][-1]["path"])
        self.assertEqual(path.name,"第 9 张.jpg")
        folder=path.parent
        self.assertFalse(list(folder.glob("*.zip")))
        index=json.loads((folder/f"wechat-originals-{folder.name}.json").read_text("utf-8"))
        self.assertEqual((index["version"],index["batch"]),(2,folder.name))
        self.assertEqual([(folder/e["name"]).read_bytes()[0] for e in index["files"]],list(range(17)))
        self.assertIn("已收齐 17 个原件",result["warning"])

    def test_direct_host_keeps_all_original_references_in_order(self):
        for n in range(30):
            f=self.received / f"image {n}.jpg"
            f.write_bytes(bytes([n])*1024)
            self.assertTrue(self.cap.add_captured_file(f))
        with patch.dict(v.os.environ,{"CANTOR_WECHAT_DIRECT_FILES":"1"}):
            result=self.cap.finalize_result("latest")
        self.assertTrue(result["ok"])
        self.assertEqual([f["name"] for f in result["files"]],[f"image {n}.jpg" for n in range(30)])

    def test_compact_nested_plain_title_is_not_the_sender(self):
        self.prepare_popup(existing=True,label="小林和小方")
        rows=[item("小方@学校",79,109),item("2026年1月2日 10:25",411,108),
              item("小林和小方",91,142),item("小林: 先用第一版设计",91,166),
              item("小方: 请检查页脚和附件",91,185),item("聊天记录",90,239)]
        cards=self.cap.detect_nested_cards_in_page(rows,0,74,714)
        self.assertEqual(len(cards),1)
        self.assertEqual(cards[0]["title"],"小林和小方")
        self.card=cards[0]
        self.cap.ocr_crop=Mock(return_value=[
            item("小林",79,109),item("2026年1月2日 10:20",412,109),
            item("先用第一版设计",79,132),item("小方",79,183),
            item("2026年1月2日 10:22",412,184),item("请检查页脚和附件",79,207)])
        popup=self.open_card(nested=True)
        self.assertTrue(popup,self.cap.result["warning"])
        self.cap.release_record(popup)
        v.wg.PostMessage.assert_not_called()

    def prepare_nested_title_error(self, *, existing=True, title="错小组", label="小组"):
        self.prepare_popup(existing=existing, label=label)
        self.card["lines"] = [item(title,105,210), item("甲：[聊天记录]",110,235),
                              item("乙：核对清单第三页",110,260), item("聊天记录",110,290)]
        self.card.update(y2=310, click_y=250)
        self.body = [item("甲",90,110),item("10:00",430,110),
                     item("内层转发",100,149), item("聊天记录",100,237),
                     item("乙",90,280),item("10:01",430,280),item("核对清单第三页",90,304)]
        self.line_read = dict(item(label,4,2), score=.99)
        self.cap.scroll_region_to_edge=Mock(return_value=self.live)
        self.cap.ocr_crop=Mock(side_effect=lambda img,**kw:
            [self.line_read] if img.shape[0]<50 else self.body)

    def test_nested_title_reread_uses_the_original_line_and_ordered_preview(self):
        self.prepare_nested_title_error()
        popup=self.open_card(nested=True)
        self.assertIsNotNone(popup,self.cap.result["warning"])
        self.assertEqual(popup["match"],"reread")
        self.assertTrue(popup["reused"])
        self.click.assert_called_once()
        self.assertTrue(np.array_equal(self.cap.ocr_crop.call_args_list[0].args[0],self.live[206:233,99:199]))
        self.cap.release_record(popup)
        v.wg.PostMessage.assert_not_called()

    def test_three_levels_recover_the_card_caption_and_insert_each_child_once(self):
        self.prepare_nested_title_error(existing=False)
        pages = {
            7: self.items + self.card["lines"],
            8: self.body[:3] + [item("甲：第三层原文请核对",100,183)] + self.body[3:],
            9: [item("甲",90,110),item("10:03",430,110),item("第三层原文请核对",90,134)],
        }
        frames = {}
        for handle, rows in pages.items():
            frame=self.image.copy()
            for i,row in enumerate(rows):
                cv2.putText(frame, "T"+str(i), (row["x1"],row["y2"]-3),
                            cv2.FONT_HERSHEY_SIMPLEX,.48,(35,35,35))
            frames[handle]=frame
        actual = []
        def tap(x,y,owner):
            self.assertEqual(owner,self.focus)
            actual.append(owner)
            self.focus += 1
        def close(h,*args):
            self.assertEqual(h,self.focus)
            self.focus -= 1
        self.clock.callback=lambda:None
        self.click.side_effect=tap
        v.wg.GetWindowText=lambda h:{7:"外层的聊天记录",8:"小组",9:"内层转发"}[h]
        v.wg.PostMessage=close
        self.cap.args.max_nested_depth=4
        self.cap.scroll_region_to_edge=Mock(side_effect=lambda h,*a,**kw:frames[h])
        self.cap.detect_visual_image_bubbles=Mock(return_value=[])
        self.cap._read_record_text=Mock()
        self.cap.ocr_crop=lambda img,**kw: ([self.line_read] if img.shape[0]<50 else
                                           [dict(r) for r in pages[self.focus]])
        with patch.multiple(v,grab_window=Mock(side_effect=lambda h:(self.rect,frames[h])),
                            grab_window_painted=self.grab_painted):
            _,text=self.cap.capture_record_popup(7)
        self.assertFalse(self.cap.result["incomplete"],self.cap.result["warning"])
        self.assertEqual(actual,[7,8])
        self.assertEqual(self.focus,7)
        self.assertEqual(text.count("【嵌套记录："),2)
        self.assertNotIn("错小组",text)
        self.assertIn("【嵌套记录：小组】",text)
        self.assertLess(text.index("【嵌套记录：内层转发】"), text.index("\n核对清单第三页"))
        self.assertFalse(self.cap._record_windows)

    def test_rereading_a_title_does_not_follow_a_changed_foreground(self):
        self.prepare_nested_title_error()
        def other(*args, **kwargs):
            self.focus=17
            self.clock.callback=lambda:None
            return [self.line_read]
        self.cap.ocr_crop.side_effect=other
        v.wp.GetWindowThreadProcessId=lambda h:(0,2 if h==17 else 1)
        self.cap._confirm_reused_record=Mock(side_effect=AssertionError)
        self.assertIsNone(self.open_card(nested=True))
        self.assertTrue(self.cap.result["incomplete"])
        self.click.assert_called_once()
        v.wg.PostMessage.assert_not_called()

    def test_explicit_nested_limits_still_stop_before_a_further_click(self):
        self.prepare_nested_title_error()
        self.clock.callback=lambda:None
        self.cap.ocr_crop=Mock(return_value=self.items + self.card["lines"])
        self.cap.detect_visual_image_bubbles=Mock(return_value=[])
        self.cap.wait_popup_rendered=Mock(return_value=(self.rect,self.live))
        for depth,opened in ((2,0),(1,3)):
            self.cap.nested_opened=opened
            self.cap.result.update(incomplete=False,warning="")
            _,text=self.cap.capture_record_popup(7,depth)
            self.assertFalse(text)
            self.assertIn("上限",self.cap.result["warning"])
        self.click.assert_not_called()

    def test_nested_window_needs_exact_recovered_title_not_partial_name(self):
        self.prepare_nested_title_error()
        self.line_read.update(text="其他小组")
        self.assertIsNone(self.open_card(nested=True))
        self.cap.ocr_crop.assert_called_once()
        self.cap.scroll_region_to_edge.assert_not_called()
        self.click.assert_called_once()
        v.wg.PostMessage.assert_not_called()

    def test_nested_title_reread_never_crosses_foreign_window_or_main_window(self):
        self.prepare_nested_title_error()
        for name,pid,main in (("小组",2,11),("小组",1,8),("设置",1,11),("微信",1,11)):
            self.focus,self.title,self.popup_pid,self.cap._main_hwnd=7,name,pid,main
            self.assertIsNone(self.open_card(nested=True))
        self.cap.ocr_crop.assert_not_called()
        v.wg.PostMessage.assert_not_called()

    def test_title_reread_rejects_conflicting_numbers_symbols_and_ambiguous_lines(self):
        self.prepare_nested_title_error()
        title=self.card["lines"][0]
        for before,after in [("小组1","小组2"),("甲🐰","甲🐈"),("甲2","甲")]:
            title["text"]=before
            self.line_read["text"]=after
            self.assertFalse(self.cap._reread_nested_title(self.live,self.card))
        title["text"]="错小组"
        self.line_read.update(text="小组",score=.5)
        self.assertFalse(self.cap._reread_nested_title(self.live,self.card))
        self.cap.ocr_crop.side_effect=None
        self.cap.ocr_crop.return_value=[dict(self.line_read,score=.99)]*2
        self.assertFalse(self.cap._reread_nested_title(self.live,self.card))

    def test_corrected_nested_title_rejects_wrong_record_sender_and_cross_message_hits(self):
        self.prepare_nested_title_error()
        def matches(rows):
            return self.cap._preview_evidence(self.live,rows,self.card,"reread")
        self.assertTrue(matches(self.body))
        self.assertFalse(matches(self.body[:-1]))
        self.assertFalse(matches(self.body[1:]))
        self.assertFalse(matches(self.body[:3]+self.body[4:]))
        self.assertFalse(matches(self.body[:-1]+[item("完全不同的正文",90,304)]))
        self.assertFalse(matches(self.body[:4]+[item("核对清单第三页",90,280),self.body[5]]))
        self.assertFalse(matches(self.body[:-1]+[item("核对清单",90,304),item("乙",90,340),
                                                 item("10:02",430,340),item("第三页",90,370)]))

    def test_window_appears_late_or_click_is_dropped(self):
        self.prepare_popup()
        self.clock.callback=lambda:setattr(self,"focus",8) if self.clock.now>2.55 else None
        opened=self.open_card()
        self.assertEqual(opened["hwnd"],8)
        self.click.assert_called_once_with(155,266,owner=7)
        self.cap.release_record(opened)
        v.wg.PostMessage.assert_called_once()
        self.focus=7
        self.click.reset_mock()
        self.clock.callback=lambda:setattr(self,"focus",8) if self.click.call_count==2 else None
        self.assertEqual(self.open_card(nested=True)["hwnd"],8)
        self.assertEqual(self.click.call_count,2)
        self.assertNotEqual(*self.click.call_args_list)

    def test_timeout_bounds_and_rechecks(self):
        self.prepare_popup()
        self.clock.callback=lambda:None
        self.assertIsNone(self.open_card())
        self.assertTrue(self.cap.result["incomplete"])
        self.assertEqual(self.click.call_count,3)
        self.assertEqual(v.grab_window_painted.call_count,3)
        self.assertLess(self.clock.now,10)

    def test_stale_card_does_not_get_clicked(self):
        self.prepare_popup()
        self.set_frame(self.image)
        self.cap._refind_transfer_card=Mock(return_value=None)
        self.assertIsNone(self.open_card())
        self.assertTrue(self.cap.result["incomplete"])
        self.click.assert_not_called()

    def test_nested_reflow_cannot_select_older_card(self):
        self.prepare_popup()
        self.set_frame(self.image)
        self.assertIsNone(self.open_card(nested=True))
        self.click.assert_not_called()

    def test_same_card_at_new_location_is_verified_twice(self):
        self.prepare_popup()
        new=(200,21,776,749)
        self.cap._refind_transfer_card=Mock(return_value=(new,self.live,self.card))
        v.grab_window_painted.side_effect=[(new,self.live),(new,self.live)]
        v.wg.GetWindowRect=lambda hwnd:new if hwnd==self.owner else self.rect
        self.assertTrue(self.open_card())
        self.click.assert_called_once_with(340,266,owner=7)

    def test_window_moves_after_last_paint_before_click(self):
        self.prepare_popup()
        v.wg.GetWindowRect=lambda hwnd:(10,10,820,760)
        self.assertIsNone(self.open_card())
        self.click.assert_not_called()

    def test_missing_emoji_needs_record_layout_and_matching_body(self):
        for symbol in ["🐰","🫧","👩🏽‍💻","🇨🇳","✨","🏳️‍🌈"]:
            self.prepare_popup(existing=True,label="甲"+symbol+"的聊天记录")
            rows=[item("甲",83,112), item("13:22",428,112),item("sample text",82,151)]
            self.cap.ocr_crop=Mock(return_value=rows)
            found=self.open_card()
            self.assertTrue(found,self.cap.result["warning"])
            self.assertEqual(found["match"],"variant")
            self.cap.release_record(found)
            v.wg.PostMessage.assert_not_called()
            self.assertEqual(self.click.call_count,1)

    def test_matching_emoji_stem_with_wrong_preview_stops_on_that_popup(self):
        self.prepare_popup(label="甲🐰的聊天记录")
        self.cap.ocr_crop=Mock(return_value=[item("甲",84,118),item("12:33",430,118),item("wrong",84,145)])
        self.cap.scroll_region_to_edge=Mock(return_value=self.live)
        self.assertIsNone(self.open_card())
        self.assertIn("预览",self.cap.result["warning"])
        self.assertEqual(self.click.call_count,1)
        v.wg.PostMessage.assert_not_called()

    def test_different_name_number_and_explicit_symbols_stay_distinct(self):
        for first,second in (("甲2","甲3"),("甲","乙🐰"),("甲🐈","甲🐰"),("A-B","AB"),("甲","甲乙")):
            self.assertFalse(v._caption_variant(first+"的聊天记录",second+"的聊天记录"))
        self.prepare_popup(label="乙的聊天记录")
        self.assertIsNone(self.open_card())
        self.assertIn("标题",self.cap.result["warning"])
        self.assertNotIn("切换窗口",self.cap.result["warning"])

    def test_wrong_initial_label_can_settle_on_the_opened_viewer(self):
        self.prepare_popup(label="正在加载")
        def update():
            self.focus=8
            if self.clock.now>.65:
                self.title="甲的聊天记录"
        self.clock.callback=update
        opened=self.open_card()
        self.assertEqual(opened["hwnd"],8)
        self.assertEqual(self.click.call_count,1)

    def test_fresh_exact_background_viewer_visibly_replaces_its_caller(self):
        self.prepare_popup()
        self.clock.callback=lambda:None
        def clicked(*args,**kwargs):
            self.history.append(dict(hwnd=8,pid=1,title=self.title,cls="QtWindowIcon",w=576,h=728))
        self.click.side_effect=clicked
        v.force_foreground.side_effect=lambda h:setattr(self,"focus",h)
        self.cap.ocr_crop=Mock(return_value=[item("sample text",100,145)])
        win=self.open_card()
        self.assertEqual(win["hwnd"],8)
        self.click.assert_called_once()
        v.force_foreground.assert_called_once_with(8)

    def test_other_application_is_never_replaced_by_a_late_viewer(self):
        self.prepare_popup()
        def clicked(*args,**kwargs):
            self.history.append(dict(hwnd=8,pid=1,title=self.title,cls="QtWindowIcon",w=576,h=728))
            self.focus=31
        self.click.side_effect=clicked
        self.clock.callback=lambda:None
        v.wp.GetWindowThreadProcessId=lambda h:(0,1 if h in (7,8) else 2)
        self.assertIsNone(self.open_card())
        self.assertIn("其他程序",self.cap.result["warning"])
        v.force_foreground.assert_not_called()
        self.click.assert_called_once()

    def test_repeated_sender_at_seam_uses_same_canonical_label_with_or_without_first_read(self):
        self.cap._record_windows[7]=(1,"示例")
        self.cap._consistent_sender=Mock(return_value="旅人🌟")
        frame=self.image.copy()
        cv2.putText(frame,"name",(80,123),cv2.FONT_HERSHEY_SIMPLEX,.45,(100,)*3)
        stamp=item("10:30",460,105)
        recovered=self.cap._recover_sender_labels(frame,[stamp],74,714,"旅人的聊天记录")
        self.assertEqual(recovered[0]["text"],"旅人🌟")
        second=self.cap._recover_sender_labels(frame,[item("旅人&",80,105),stamp],74,714,"旅人的聊天记录")
        self.assertEqual(second[0]["text"],recovered[0]["text"])
        self.assertTrue(all(r["verified_label"]for r in [recovered[0],second[0]]))

    def test_generic_caption_needs_independent_preview_even_when_new(self):
        self.prepare_popup(label="聊天记录")
        self.cap.ocr_crop=Mock(return_value=[item("sample text",110,150)])
        self.assertIsNone(self.open_card())
        self.click.assert_called_once()
        self.assertIn("预览",self.cap.result["warning"])
        v.wg.PostMessage.assert_not_called()

    def test_same_caption_but_mismatched_text_cannot_fall_back_to_photos(self):
        self.prepare_popup(existing=True)
        self.card["lines"].insert(2,item("甲：[图片]",110,248))
        self.cap.ocr_crop=Mock(return_value=[item("甲",83,109),item("12:30",421,109),
                                             item("a different message",80,150)])
        self.cap._record_photos=Mock(return_value=True)
        self.cap.scroll_region_to_edge=Mock(return_value=self.live)
        self.assertIsNone(self.open_card())
        self.click.assert_called_once()

    def test_viewer_recycled_while_on_page_never_clicks_again(self):
        self.prepare_popup()
        opened=self.open_card()
        self.title="乙的聊天记录"
        with self.assertRaises(v.CaptureInputError):
            self.cap._wait_record_focus(opened["hwnd"],self.rect)
        self.click.assert_called_once()

    def test_delayed_child_close_and_unrelated_focus(self):
        self.prepare_popup()
        popup=self.open_card()
        self.clock.callback=lambda:setattr(self,"focus",7) if self.clock.now>.52 else None
        self.cap._return_from_record(7,self.rect,popup)
        self.assertEqual(self.focus,7)
        self.clock.callback=lambda:None
        self.focus=20
        with self.assertRaises(v.CaptureInputError):
            self.cap._return_from_record(7,self.rect,popup)
        v.force_foreground.assert_not_called()

    def test_symbol_name_requires_actual_small_glyph_and_caption(self):
        tile=np.full((26,236,3),250,np.uint8)
        self.assertFalse(self.cap._punctuation_sender("。的聊天记录",tile))
        cv2.circle(tile,(10,17),2,(123,123,123),1)
        self.assertEqual(self.cap._punctuation_sender("。的聊天记录",tile),"。")
        self.assertFalse(self.cap._punctuation_sender("甲的聊天记录",tile))
        cv2.putText(tile,"A",(24,16),cv2.FONT_HERSHEY_SIMPLEX,.45,(100,)*3)
        self.assertFalse(self.cap._punctuation_sender("。的聊天记录",tile))

    def test_emoji_store_accepts_only_matching_single_glyph_and_never_a_name(self):
        import json
        icon=np.full((12,11,3),250,np.uint8)
        cv2.circle(icon,(5,6),5,(30,160,205),-1)
        cv2.circle(icon,(5,5),2,(216,71,103),-1)
        frame=self.image.copy()
        self.cap._color_icon=Mock(return_value=(22,33,icon))
        self.cap._emoji_store=lambda:self.root/"symbols.json"
        self.assertIsNone(self.cap._emoji_symbol(frame,icon,"甲🌟的聊天记录","乙"))
        self.cap._color_icon.return_value=(22,33,255-icon)
        self.assertIsNone(self.cap._emoji_symbol(frame,icon,"甲🌟的聊天记录","甲"))
        self.cap._color_icon.return_value=(22,33,icon)
        self.assertEqual(self.cap._emoji_symbol(frame,icon,"甲🌟的聊天记录","甲"),"🌟")
        self.cap._save_verified_glyphs()
        data=json.loads((self.root/"symbols.json").read_text(encoding="utf-8"))
        self.assertEqual(list(data.values()),["🌟"])
        self.assertRegex(next(iter(data)),r"^[a-f0-9]{64}$")
        self.cap._glyphs=None
        data[next(iter(data))]="nickname"
        (self.root/"symbols.json").write_text(json.dumps(data),encoding="utf-8")
        self.assertIsNone(self.cap._emoji_symbol(frame,icon,"匿名记录","乙"))

    def test_preview_coverage_is_checked_for_each_viewer(self):
        self.cap._record_hints[7]=("图片","图片","视频","聊天记录")
        self.cap._record_hints[8]=("图片",)
        self.cap._check_preview_coverage(8,[{"media_index":0,"text":"[图片]"}],{})
        self.assertFalse(self.cap.result["incomplete"])
        rows=[{"media_index":0,"text":"[图片]"},{"text":"[图片]"},
              {"media_index":1,"text":"[视频]（时长 1:32）"}]
        self.cap._check_preview_coverage(7,rows,{"sub":True})
        self.assertTrue(self.cap.result["incomplete"])
        self.assertIn("少于",self.cap.result["warning"])

    def test_outer_capture_rejects_staged_file_replaced_at_same_size(self):
        source=self.received/"part.pdf"
        source.write_bytes(b"same")
        self.assertTrue(self.cap.add_captured_file(source))
        dest=Path(self.cap.captured_files[0]["path"])
        replacement=dest.with_name("independent.pdf")
        replacement.write_bytes(b"size")
        replacement.replace(dest)
        final=self.cap.finalize_result("record")
        self.assertTrue(final['incomplete'])
        self.assertFalse(final['ok'])

    def test_native_copy_replaces_only_the_matching_lines(self):
        old=[dict(item("Alice",80,105),gy=115),dict(item("test",80,127),gy=137),
             dict(item("wrong",95,144),gy=154),dict(item("Bob",80,184),gy=194)]
        other=[(115,127,171,130,161,"original  line\nsecond line")]
        new=self.cap._apply_record_text(old,other)
        self.assertEqual([r["text"]for r in sorted(new,key=lambda r:r["gy"])],
                         ["Alice","original  line\nsecond line","Bob"])

    def test_nested_originals_return_in_reading_order_despite_copy_order(self):
        for name,position in (("last.png",(418,)),("third.png",(120,275)),
                              ("second.png",(120,193,100)),("first.png",(120,70))):
            path=self.received/name
            path.write_bytes(name.encode())
            self.assertTrue(self.cap.add_captured_file(path))
            self.cap._attachment_order[self.cap.captured_files[-1]["path"]]=position
        self.assertEqual([f["name"] for f in self.cap.finalize_result("record")["files"]],
                         ["first.png","second.png","third.png","last.png"])
        (self.received/"last.png").write_bytes(b"changed")
        self.assertFalse(self.cap.finalize_result("record")["ok"])

    def test_existing_window_needs_preview_and_is_never_closed(self):
        self.prepare_popup(existing=True)
        self.cap.ocr_crop=Mock(return_value=[item("sample text",120,160)])
        win=self.open_card()
        self.assertTrue(win["reused"])
        self.cap.release_record(win)
        v.wg.PostMessage.assert_not_called()
        self.focus=7
        self.cap.ocr_crop=Mock(return_value=[item("different",120,160)])
        self.assertIsNone(self.open_card())
        v.wg.PostMessage.assert_not_called()

    def test_another_chat_or_another_process_is_not_a_record(self):
        self.prepare_popup(label="乙的聊天记录")
        self.assertIsNone(self.open_card())
        self.assertEqual(self.click.call_count,1)
        for name,pid in [("微信",1),("甲的聊天记录",2)]:
            self.focus,self.title,self.popup_pid=7,name,pid
            self.click.reset_mock()
            self.assertIsNone(self.open_card())
            self.assertEqual(self.click.call_count,1)
        v.wg.PostMessage.assert_not_called()

    def test_recycled_handle_cannot_close_a_different_window(self):
        self.prepare_popup()
        win=self.open_card()
        self.title="另一聊天记录"
        self.cap.release_record(win)
        v.wg.PostMessage.assert_not_called()

    def test_input_never_hits_the_wrong_window(self):
        v.wg.GetAncestor=lambda hwnd,mode:99
        v.wg.WindowFromPoint=lambda pt:99
        user=Mock()
        with patch.object(v.ctypes.windll,"user32",user),patch.object(v.wa,"GetCursorPos",return_value=(40,48)):
            with self.assertRaises(v.CaptureInputError):
                v.send_click(40,48,owner=7)
            user.SetCursorPos.return_value=0
            with self.assertRaises(v.CaptureInputError):
                v.send_click(40,48,owner=7)
            user.SendInput.assert_not_called()

    def test_open_stress_across_delays_and_lost_clicks(self):
        self.prepare_popup()
        for index in range(120):
            self.focus = 7
            self.click.reset_mock()
            self.start = self.clock.now
            picked = index % 3 + 1
            after = (.01, .27, .8, 1.4, 2.2)[(index // 3) % 5]
            last = [self.start]
            def clicked(*args, **kw):
                last[0] = self.clock.now
            def show():
                if self.click.call_count >= picked and self.clock.now - last[0] >= after:
                    self.focus = 8
            self.click.side_effect = clicked
            self.clock.callback = show
            window = self.open_card(nested=bool(index % 2))
            self.assertIsNotNone(window)
            self.assertEqual(self.click.call_count,picked)
            self.cap.release_record(window)
            self.assertFalse(self.cap.opened_popups)
        self.assertEqual(v.wg.PostMessage.call_count,120)

    def test_relocate_requires_unique_preview_and_same_selection(self):
        self.prepare_popup()
        self.cap.check_transfer_header = Mock(return_value=(True,self.rect,self.live,80))
        self.cap.detect_chat_pane_bounds = Mock(return_value=(80,74,540,700))
        self.cap.ocr_crop = Mock(return_value=[])
        for timeline in [[self.card,self.card.copy()], [self.card,dict(self.card,text="另一个目标")]]:
            self.cap.extract_transfer_timeline = Mock(return_value=timeline)
            self.assertIsNone(self.cap._refind_transfer_card(7,self.card))
        self.cap.extract_transfer_timeline = Mock(return_value=[self.card])
        self.assertIsNotNone(self.cap._refind_transfer_card(7,self.card))

    def test_scroll_delay_uses_the_latest_image_before_a_retry(self):
        self.prepare_popup()
        self.clock.callback=lambda:self.set_frame(self.image)
        self.cap._refind_transfer_card=Mock(return_value=None)
        self.assertIsNone(self.open_card())
        self.assertEqual(self.click.call_count,1)
        self.assertTrue(self.cap.result["incomplete"])

    def test_ocr_spaces_and_hardlinks_in_downloaded_record(self):
        rec, _ = self.mirrored()
        r = self.collect([card("2.1示例.docx", False)])
        self.assertTrue(r["ok"])
        self.assertEqual([f["name"] for f in r["files"]], [rec.name])
        self.cap._trigger_file_card_download.assert_not_called()
        self.assertTrue(v._file_name_matches("2.1 示例 (1).docx", "2.1示例.docx"))
        self.assertFalse(v._file_name_matches("2.1 示例旧.docx", "2.1示例.docx"))
        self.assertFalse(v._file_name_matches("a b.docx", "ab.docx"))

    def test_record_temp_must_be_fresh_and_equal(self):
        record, temp = self.mirrored()
        temp.write_bytes(b"q" * 1024)
        v.grab_window_painted.return_value = (self.rect, None)
        def receive():
            if 1.5 < self.clock.now < 2:
                temp.write_bytes(record.read_bytes())
        self.clock.callback = receive
        result = self.collect([card("2.1示例.docx")])
        self.assertTrue(result["ok"])
        self.assertEqual([f["name"] for f in result["files"]], [record.name])
        self.assertLess(self.clock.now, 4)

    def test_busy_temp_file_is_rechecked_without_another_click(self):
        rec, temp = self.mirrored()
        v.grab_window_painted.return_value = (self.rect, None)
        def receive():
            if not temp.exists():
                temp.write_bytes(rec.read_bytes())
        self.clock.callback = receive
        unlocked = v._same_stable_bytes
        def verify(*args):
            if self.clock.now < 1.5:
                return None
            return unlocked(*args)
        with patch.object(v, "_same_stable_bytes", side_effect=verify) as verify_calls:
            r = self.collect([card("2.1示例.docx")])
        self.assertTrue(r["ok"])
        self.assertGreaterEqual(verify_calls.call_count, 2)
        self.cap._trigger_file_card_download.assert_called_once()

    def test_copy_ocr_name_requires_one_matching_original(self):
        source = self.received / "2.1 示例.docx"
        source.write_bytes(b"a"*1024)
        self.cap.ocr_crop = Mock(return_value=[item("复制", 12, 24)])
        self.cap.try_right_click_copy = v.VisualWeChatCapturer.try_right_click_copy.__get__(self.cap)
        menu = [{"hwnd": 88, "cls": "ToolSaveBits"}]
        with patch.multiple(v, send_click=Mock(), send_key=Mock(),
                            enum_wechat_windows=Mock(side_effect=[[], menu, [], menu, [], menu]),
                            grab_window=Mock(return_value=(self.rect, self.image)),
                            wp=SimpleNamespace(GetWindowThreadProcessId=lambda h:(11,32)),
                            save_clipboard=Mock(return_value={"contents":[],"sequence":1}),
                            restore_clipboard=Mock(),_clipboard_from_weixin=Mock(return_value=True),
                            wait_clipboard_media=Mock(side_effect=[("files",[source, source]),
                                                                  ("files",[source]), ("files",[source])])):
            self.assertFalse(self.cap.try_right_click_copy(7,120,155, expected=card("2.1示例.docx")))
            self.assertFalse(self.cap.try_right_click_copy(7,120,155, expected=card("2.1示例.docx",size=4096)))
            self.assertTrue(self.cap.try_right_click_copy(7,120,155, expected=card("2.1示例.docx")))
            self.assertEqual(v.restore_clipboard.call_count,3)
        self.assertEqual([f["name"] for f in self.cap.captured_files], [source.name])

    def test_truncated_names_are_only_accepted_for_a_copied_record_slot(self):
        name="示例文档"*5
        source=self.root/"Rec"/"record"/"F"/"2"/(name+".docx")
        fc=card(name[:16]+"..后缀.docx",False)
        self.assertTrue(v._copied_record_alias(source,fc))
        self.assertFalse(v._card_name_matches(source.name,fc["name"],1))
        for wrong in (source.with_suffix(".pdf"),self.received/source.name,source.with_name(name[:-2]+".docx"),
                      source.with_name("另"+name[1:]+".docx")):
            self.assertFalse(v._copied_record_alias(wrong,fc))
        for wrong in (dict(fc,size_mb=0),dict(fc,name="示例..后缀.docx"),dict(fc,name=name+"后缀.docx")):
            self.assertFalse(v._copied_record_alias(source,wrong))

    def test_copy_reopens_only_a_dismissed_menu_on_an_unchanged_target(self):
        self.cap.ocr_crop=Mock(return_value=[item("复制",12,24)])
        menu=[dict(hwnd=88,cls="Qt51514QWindowToolSaveBits")]
        same=self.image.copy()
        same[120:130,120:140]=20
        changed=same.copy()
        changed[120,120]=21
        v.wg.WindowFromPoint=lambda p:7
        v.wg.GetAncestor=lambda h,mode:h
        v.wg.IsWindowVisible=lambda h:False
        for reason,after,attempts in [(v._CopyMenuGone("gone"),same,2),
                                      (v._CopyMenuGone("gone"),changed,1),
                                      (v.CaptureInputError("delivery unknown"),same,1)]:
            tap=Mock(side_effect=[None,reason,None,None])
            with patch.multiple(v,send_click=tap,enum_wechat_windows=Mock(side_effect=[[],menu,[],menu]),
                                grab_window=Mock(return_value=(self.rect,self.image)),
                                _target_patch=Mock(side_effect=[(self.rect,same),(self.rect,after)]),
                                wp=SimpleNamespace(GetWindowThreadProcessId=lambda h:(11,32)),
                                save_clipboard=Mock(return_value={"contents":[],"sequence":1}),
                                restore_clipboard=Mock()):
                if attempts==2:
                    with self.cap._copy_menu(7,120,155) as ctx:
                        self.assertEqual(ctx[:2],(32,88))
                else:
                    with self.assertRaises(v.CaptureInputError):
                        with self.cap._copy_menu(7,120,155):
                            self.fail("copy should not be dispatched")
                self.assertEqual(tap.call_count,2*attempts)
                self.assertEqual(v.restore_clipboard.call_count,attempts)

    def test_stale_download_status_does_not_open_a_local_document(self):
        source=self.received/"example.docx"
        source.write_bytes(b"x"*1024)
        self.cap.try_right_click_copy.side_effect=lambda *a,**kw:self.cap.add_captured_file(source)
        self.assertTrue(self.collect([card(source.name,True)])["ok"])
        self.cap._trigger_file_card_download.assert_not_called()

    def test_untouched_old_cache_and_wrong_slot_are_not_receipts(self):
        record, temp = self.mirrored()
        temp.write_bytes(record.read_bytes())
        wrong = temp.with_name("4")
        v.grab_window_painted.return_value = (self.rect, None)
        def receive():
            if not wrong.exists():
                wrong.write_bytes(record.read_bytes())
        self.clock.callback = receive
        result = self.collect([card("2.1示例.docx")])
        self.assertFalse(result["ok"])
        self.assertFalse(result["files"])

    def test_different_bytes_or_different_chat_never_match(self):
        record, temp = self.mirrored()
        other = self.root / "cache/month/Message/other/RecTmp/current/Temp/2"
        other.parent.mkdir(exist_ok=True, parents=True)
        v.grab_window_painted.return_value = (self.rect, None)
        def receive():
            if not temp.exists():
                temp.write_bytes(b"x"*1023 + b"z")
                other.write_bytes(record.read_bytes())
        self.clock.callback = receive
        result = self.collect([card("2.1示例.docx")])
        self.assertFalse(result["ok"])
        self.assertFalse(result["files"])

    def test_distinct_files_with_same_compact_name_are_ambiguous(self):
        self.mirrored()
        (self.received / "2.1示例.docx").write_bytes(b"b"*1024)
        self.assertFalse(self.collect([card("2.1示例.docx", False)])["ok"])
        self.assertFalse(self.cap.captured_files)

    def test_new_hardlink_to_stale_file_is_not_a_download(self):
        rec, _ = self.mirrored("archive.docx")
        link = self.received / "archive (1).docx"
        v.grab_window_painted.return_value = (self.rect, None)
        def receive():
            if not link.exists():
                link.hardlink_to(rec)
        self.clock.callback = receive
        r = self.collect([card(rec.name)])
        self.assertFalse(r["ok"])
        self.assertFalse(r["files"])

    def test_downloaded_uses_card_without_directory_lookup(self):
        source = self.received / "report.pdf"
        source.write_bytes(b"A"*1024)
        self.cap.try_right_click_copy.side_effect = lambda *a, **kw: self.cap.add_captured_file(source)
        with patch.object(v, "get_wechat_file_dirs", side_effect=AssertionError("unneeded scan")):
            r = self.collect([card(source.name, False)])
        self.cap._trigger_file_card_download.assert_not_called()
        self.assertTrue(r["ok"])
        self.assertEqual(Path(r["files"][0]["path"]).read_bytes(), source.read_bytes())

    def test_downloaded_fallback_unique_or_ambiguous(self):
        (self.received / "draft.pdf").write_bytes(b"A"*1024)
        (self.received / "draft (1).pdf").write_bytes(b"B"*1024)
        r = self.collect([card("draft.pdf", False)])
        self.assertFalse(r["ok"])
        self.assertTrue(r["incomplete"])
        self.assertFalse(r["files"])
        self.cap._trigger_file_card_download.assert_not_called()

    def test_not_downloaded_old_file_and_partial_writes(self):
        (self.received / "report.pdf").write_bytes(b"stale"*205)
        new = self.received / "report (1).pdf"
        def change():
            if self.clock.now < 1.0:
                new.write_bytes(b"x"*700)
            elif self.clock.now < 1.5:
                new.write_bytes(b"y"*1024)
        self.clock.callback = change
        r = self.collect([card("report.pdf")])
        self.cap._trigger_file_card_download.assert_called_once()
        self.assertTrue(r["ok"])
        self.assertEqual(Path(r["files"][0]["path"]).read_bytes(), b"y"*1024)
        self.assertGreater(self.clock.now, 1.5)

    def test_stalled_download_never_reuses_old_file(self):
        (self.received / "old.pdf").write_bytes(b"stale"*205)
        v.grab_window_painted.return_value = (self.rect, None)
        r = self.collect([card("old.pdf")])
        self.assertFalse(r["ok"])
        self.assertTrue(r["incomplete"])
        self.assertFalse(r["files"])
        self.assertLess(self.clock.now, 38)

    def test_ten_downloads_finish_out_of_order_with_one_scan_per_poll(self):
        cards = [card(f"report-{i}.pdf") for i in range(10)]
        def change():
            for i in range(10):
                p = self.received / cards[i]["name"]
                if not p.exists() and self.clock.now > (9-i)*.24:
                    p.write_bytes(bytes([i])*1024)
        v.grab_window_painted.return_value = (self.rect, None)
        self.clock.callback = change
        with patch.object(v, "scan_wechat_files", wraps=v.scan_wechat_files) as scan:
            r = self.collect(cards)
        self.assertTrue(r["ok"])
        self.assertEqual(self.cap._trigger_file_card_download.call_count, 10)
        self.assertLessEqual(scan.call_count, 8)
        self.assertEqual([f["name"] for f in r["files"]], [c["name"] for c in cards])
        self.assertEqual([Path(f["path"]).read_bytes() for f in r["files"]], [bytes([i])*1024 for i in range(10)])

    def test_already_downloading_not_clicked_again(self):
        path = self.received / "media.zip"
        def change():
            if not path.exists():
                path.write_bytes(b"A"*1024)
        self.clock.callback = change
        r = self.collect([card(path.name, False, label="接收中 50%")])
        self.assertTrue(r["ok"])
        self.cap._trigger_file_card_download.assert_not_called()

    def test_expired_and_overflow_never_succeed(self):
        self.assertFalse(self.collect([card("missing.zip", False, label="已过期")])["ok"])
        self.cap.expired_files.clear()
        self.cap.result.update(ok=True, incomplete=False)
        self.cap.captured_files = [{"kind":"file"} for _ in range(11)]
        self.assertFalse(self.cap.finalize_result("record")["ok"])

    def test_sample_collision_does_not_drop_same_name_files(self):
        with patch.object(v, "compute_fast_file_fingerprint", return_value="sampled:test"):
            for i in range(2):
                p = self.received / f"dir-{i}"
                p.mkdir()
                src = p / "x.bin"
                src.write_bytes(b"a"*20+bytes([i])+b"z"*20)
                self.assertTrue(self.cap.add_captured_file(src))
                self.assertTrue(self.cap.add_captured_file(src))
        self.assertEqual(len(self.cap.captured_files),2)

    def test_exact_menu_reuse_is_pixel_sensitive_and_coordinates_are_fresh(self):
        cap = self.cap
        cap.ocr = Mock(return_value=([([[0,1],[10,1],[10,12],[0,12]],"复制",.99)],None))
        a = cap.ocr_crop(self.image)
        a[0]["text"] = "mutated"
        b = cap.ocr_crop(self.image,50,20)
        self.assertEqual((b[0]["text"],b[0]["x1"],b[0]["y1"]),("复制",50,21))
        self.assertEqual(cap.ocr.call_count,1)
        self.image[1,1,1] ^= 1
        cap.ocr_crop(self.image)
        self.assertEqual(cap.ocr.call_count,2)
        cap.ocr.return_value=([],None)
        cap.ocr_crop(self.image[:100])
        cap.ocr_crop(self.image[:100])
        self.assertEqual(cap.ocr.call_count,4)

    def test_unconfirmed_boundary_and_blank_frames_are_not_success(self):
        self.set_frame(self.image)
        self.assertIsNone(self.cap.scroll_region_to_edge(7,self.rect,100,100,(60,74,556,714),max_bursts=0))
        self.assertTrue(self.cap.result["incomplete"])
        with patch.object(v, "grab_window", return_value=(self.rect,self.image)):
            self.assertEqual(self.grab_painted(7, retries=3),(None,None))

    grab_painted = staticmethod(v.grab_window_painted)

    def set_frame(self, image):
        v.grab_window_painted.return_value=(self.rect,image)
        return True

    def test_late_photo_after_text_renders_on_same_page_before_scroll(self):
        cap = self.cap
        loaded = self.image.copy()
        cv2.rectangle(loaded,(88,170),(329,317),(120,100,80),-1)
        cv2.circle(loaded,(161,230),47,(10,240,237),-1)
        cap.wait_popup_rendered = Mock(return_value=(self.rect,self.image))
        cap.scroll_region_to_edge = Mock(return_value=self.image)
        cap.ocr_crop = Mock(return_value=self.items)
        cap.detect_nested_cards_in_page = Mock(return_value=[])
        cap.detect_file_cards_in_page = Mock(return_value=[])
        orig = self.received / "photo.png"
        orig.write_bytes(b"verified original")
        def copy(*args,**kw):
            v.send_wheel.assert_not_called()
            self.assertGreaterEqual(self.clock.now,1.5)
            return cap.add_captured_file(orig)
        cap.try_right_click_copy.side_effect=copy
        v.grab_window_painted.side_effect=lambda *a,**kw:(self.rect,self.image if self.clock.now<1.5 else loaded)
        title,text = cap.capture_record_popup(7)
        self.assertFalse(cap.result["incomplete"],cap.result["warning"])
        self.assertIn("[图片]",text)
        self.assertEqual(len(cap.captured_files),1)
        self.assertEqual(Path(cap.captured_files[0]["path"]).read_bytes(),orig.read_bytes())

    def test_never_loaded_slot_with_no_text_or_explicit_spinner(self):
        self.set_frame(self.image)
        for rows in [self.items, self.items+[item("图片加载中…",90,207)]]:
            self.cap.result.update(ok=True,incomplete=False)
            self.cap.settle_record_page(7,self.rect,self.image,rows,74,714,timeout=2)
            self.assertTrue(self.cap.result["incomplete"])
            v.send_wheel.assert_not_called()

    def test_moved_or_closed_window_does_not_click(self):
        for actual,frame in [(None,None),((120,80,696,808),self.image)]:
            self.cap.result.update(ok=True,incomplete=False)
            v.grab_window_painted.return_value=(actual,frame)
            self.cap.settle_record_page(7,self.rect,self.image,self.items,74,714)
            self.assertTrue(self.cap.result["incomplete"])
            self.cap.try_right_click_copy.assert_not_called()

    def test_copy_retries_verify_same_slot_or_abort(self):
        bubble=dict(x1=93,x2=270,y1=140,y2=360,cx=181,cy=250,w=177,h=220)
        self.set_frame(self.image)
        self.cap.ocr_crop=Mock(return_value=[])
        self.cap.detect_visual_image_bubbles=Mock(return_value=[bubble])
        self.cap.try_right_click_copy.side_effect=[False,False,False,True]
        self.assertTrue(self.cap.copy_record_image(7,self.rect,bubble))
        self.cap.detect_visual_image_bubbles.return_value=[dict(bubble,y2=400)]
        self.cap.try_right_click_copy.side_effect=[False,True]
        self.assertFalse(self.cap.copy_record_image(7,self.rect,bubble))


    def test_half_written_file_stops_growing(self):
        f = self.received / "partial.bin"
        def stalled():
            if not f.exists():
                f.write_bytes(b"x"*512)
        self.clock.callback = stalled
        v.grab_window_painted.return_value = (self.rect,None)
        result = self.collect([card(f.name, label="1.00 KB 未下载")])
        self.assertFalse(result["ok"])
        self.assertTrue(result["incomplete"])
        self.assertFalse(result["files"])

    def test_pending_photo_even_when_another_photo_is_ready(self):
        frame = self.image.copy()
        cv2.rectangle(frame,(82,170),(297,293),(30,50,120),-1)
        items = self.items + [item("Bob",87,333),item("10:31",442,333)]
        self.set_frame(frame)
        self.cap.settle_record_page(7,self.rect,frame,items,74,714,timeout=1.3)
        self.assertTrue(self.cap.result["incomplete"])
        self.cap.try_right_click_copy.assert_not_called()

    def test_same_name_ambiguous_new_files_never_pick_the_newest(self):
        def simultaneous():
            if not (self.received/"x.pdf").exists():
                (self.received/"x.pdf").write_bytes(b"x"*1024)
                (self.received/"x (1).pdf").write_bytes(b"y"*1024)
        self.clock.callback=simultaneous
        v.grab_window_painted.return_value=(self.rect,None)
        self.assertFalse(self.collect([card("x.pdf")])["ok"])
        self.assertEqual(self.cap.captured_files,[])

    def test_missing_original_and_explicit_old_session(self):
        self.assertFalse(self.collect([card("nonexistent.pdf",False)])["ok"])
        self.cap._trigger_file_card_download.assert_not_called()

    def test_downloaded_and_new_mix_does_not_swap_order(self):
        path=self.received/"local.pdf"
        path.write_bytes(b"L"*1024)
        def new_file():
            p=self.received/"new.pdf"
            if not p.exists():
                p.write_bytes(b"N"*1024)
        self.clock.callback=new_file
        r=self.collect([card("new.pdf"),card("local.pdf",False)])
        self.assertTrue(r["ok"])
        self.assertEqual([Path(t["path"]).read_bytes()[0] for t in r["files"]],[78,76])
        self.cap._trigger_file_card_download.assert_called_once()

    def test_attention_to_repeated_messages_and_overlaps(self):
        rows=[]
        for i in range(128):
            row=item("收到",92,86+i*58)
            row.update(gy=row["cy"], gy2=row["y2"])
            rows.append(row)
        self.assertEqual(self.cap.format_popup_rows(rows,576,{}).splitlines(),["收到"]*128)

    def test_actual_scrolling_overlap_and_static_repeat(self):
        rng=np.random.default_rng(53)
        image=rng.integers(0,255,(1280,430,3),dtype=np.uint8)
        for offset in [1,52,100,195,255]:
            dy,score=self.cap.compute_scroll_dy(image[:600],image[offset:600+offset])
            self.assertGreaterEqual(score,.86)
            self.assertEqual(dy,offset)
        self.assertEqual(self.cap.compute_scroll_dy(image[:600],image[:600]),(0,1.0))

    def test_partial_photo_at_page_seam_is_not_an_extra_transcript_marker(self):
        full = dict(y1=350,y2=580,w=160)
        clipped = dict(y1=80,y2=180,w=159)
        next_photo = dict(y1=220,y2=450,w=160)
        self.cap.copy_record_image=Mock(return_value=True)
        self.cap.detect_visual_image_bubbles=Mock(side_effect=[[full],[clipped,next_photo],[next_photo]])
        visited=[]
        def page(offset):
            return self.cap.handle_page_media_and_files(7,self.rect,self.image,[],offset,set(),visited)
        self.assertEqual(page(0),([full],True))
        self.assertEqual(page(400),([next_photo],True))
        self.assertEqual(page(400),([],False))
        self.assertEqual(self.cap.copy_record_image.call_count,2)

    def test_three_page_photo_updates_the_known_extent_and_preserves_the_next_photo(self):
        # The middle view contains the whole photo. Its bottom fragment on
        # the third view overlaps the first fragment by only 23 pixels.
        seen = [(1543, 1613, 160)]
        self.assertTrue(self.cap._is_seen_image_range(1543, 1756, 160, seen))
        self.assertTrue(self.cap._is_seen_image_range(1590, 1756, 160, seen))
        self.assertEqual(seen, [(1543,1756,160)])
        self.assertFalse(self.cap._is_seen_image_range(1809,1969,160,seen))
        self.assertFalse(self.cap._is_seen_image_range(1666,1750,315,seen))

    def test_thumbnail_ocr_does_not_become_a_message(self):
        def row(txt,x,y,**extra):
            return dict(item(txt,x,y),gy=y+10,gy2=y+20,**extra)
        rows=[row("Alice",80,112), row("10:15",420,112),
              row("[图片]",80,148,media_index=0),row("text in photo",86,274),
              row("same baseline outside",282,272),row("keep this",80,310),
              row("[图片]",80,355,media_index=1)]
        actual=self.cap._record_transcript_rows(rows,[(137,296,50),(345,462,50)])
        self.assertEqual([r["text"] for r in actual],
                         ["Alice","10:15","[图片]","same baseline outside","keep this","[图片]"])
        self.assertEqual(actual[2]["gy"],216.5)

    def test_wps_card_after_two_documents_is_downloaded_once_and_never_copied_as_photo(self):
        frame = self.image.copy()
        rows = []
        names = ["Guide.pdf", "Notes.docx", "示例文档.wps"]
        for i, name in enumerate(names):
            y = 100 + i * 155
            rows += [item("Alice", 80, y), item(f"10:0{i}", 470, y),
                     item(name, 92, y + 36), item("291.7K未下载" if i == 2 else "1KB", 92, y + 63)]
            cv2.rectangle(frame, (80, y + 25), (388, y + 106), (239, 239, 239), -1)
            cv2.rectangle(frame, (326, y + 43), (365, y + 87), (160, 94, 53), -1)
            # The final message has no divider below it. Blank space extends to the bottom.
            if i < 2:
                cv2.line(frame, (80, y + 129), (544, y + 129), (240, 240, 240))
        for name in names[:2]:
            (self.received / name).write_bytes(b"x" * 1024)

        def copy(*args, expected, **kwargs):
            return self.cap.add_captured_file(self.received / expected["name"])

        def receive(host, rect, fc):
            self.assertEqual(fc["name"], names[-1])
            self.assertAlmostEqual(fc["size_mb"], 291.7 / 1024)
            (self.received / fc["name"]).write_bytes(b"w" * round(291.7 * 1024))
            return "started", None

        self.cap.try_right_click_copy.side_effect = copy
        self.cap._trigger_file_card_download.side_effect = receive
        self.cap.copy_record_image = Mock(return_value=False)
        self.cap.handle_page_media_and_files(7, self.rect, frame, rows, 0, set(), [])
        self.cap.copy_record_image.assert_not_called()
        self.cap._trigger_file_card_download.assert_called_once()
        result = self.cap.finalize_result("record")
        self.assertTrue(result["ok"], result["warning"])
        self.assertEqual([f["name"] for f in result["files"]], names)
        self.assertEqual(Path(result["files"][-1]["path"]).read_bytes(), b"w" * round(291.7 * 1024))
        self.assertEqual(v._file_card_text(rows[-1]), "291.7K")
        self.assertEqual(rows[-1]["text"], "291.7K未下载")

    def test_file_card_metadata_works_between_messages_and_at_the_end(self):
        for ext in ("WPS", "et", "ETT", "dps", "dpt", "wpt", "step", "xmind", "wpsx", "docm"):
            for middle in (True, False):
                with self.subTest(ext=ext, middle=middle):
                    frame = self.image.copy()
                    cv2.rectangle(frame, (80, 153), (389, 235), (239, 239, 239), -1)
                    rows = self.items + [item("Plan." + ext, 91, 165), item("291.7K", 91, 192),
                                         item("未下载", 149, 192)]
                    if middle:
                        cv2.line(frame, (80, 250), (544, 250), (240, 240, 240))
                        rows += [item("Bob", 85, 270), item("10:31", 472, 270), item("说明", 87, 300)]
                    cards = self.cap.detect_file_cards_in_page(rows, 714)
                    self.assertEqual([c["name"] for c in cards], ["Plan." + ext])
                    self.assertTrue(cards[0]["not_downloaded"])
                    self.assertEqual(cards[0]["inferred"], ext in ("step", "xmind", "wpsx", "docm"))
                    self.assertEqual(self.cap.detect_visual_image_bubbles(frame, (60, 74, 556, 714), rows), [])

    def test_unlisted_formats_need_a_full_name_and_aligned_size_not_a_reference(self):
        for name, label, x, y in [
                ("Alice：Plan.wps", "1MB", 92, 196), ("Alice: Plan.step", "12K", 92, 196),
                ("[文件]Plan.step", "12K", 92, 196), ("|Plan.wps", "12K", 92, 196),
                ("Plan.step", "预计 3MB 左右", 92, 196), ("Plan.step", "12K", 310, 196),
                ("Plan.step", "12K", 92, 239), ("Plan.step", "未下载", 92, 196),
                ("Plan.step", "0B", 92, 196), ("Plan.wpsx", "无", 92, 196),
                ("https://example.com", "12K", 92, 196)]:
            rows = [item(name, 92, 168), item(label, x, y)]
            self.assertEqual(self.cap.detect_file_cards_in_page(rows, 714), [], rows)

    def test_unlisted_file_no_clipboard_evidence_does_not_search_for_a_same_name_file(self):
        rows = [item("Plan.step", 92, 168), item("1KB", 92, 196)]
        cards = self.cap.detect_file_cards_in_page(rows, 714)
        (self.received / "Plan.step").write_bytes(b"old!" * 256)
        with patch.object(v, "scan_wechat_files", side_effect=AssertionError):
            result = self.collect(cards)
        self.assertFalse(result["ok"])
        self.assertIn("Plan.step", result["warning"])
        self.assertNotIn("图片", result["warning"])
        self.assertEqual(result["files"], [])
        self.cap._trigger_file_card_download.assert_not_called()

    def test_damaged_file_name_stops_before_any_image_or_document_action(self):
        rows = self.items + [item("示例文档wps", 95, 170), item("291.7K未下载", 95, 198)]
        self.cap.copy_record_image = Mock(side_effect=AssertionError)
        self.cap.handle_page_media_and_files(7, self.rect, self.image, rows, 0, set(), [])
        self.assertTrue(self.cap.result["incomplete"])
        self.assertIn("文件名", self.cap.result["warning"])
        self.cap.try_right_click_copy.assert_not_called()
        self.cap._trigger_file_card_download.assert_not_called()
        rows[-2]["text"] = "示例文档．WPS"
        cards = self.cap.detect_file_cards_in_page(rows)
        self.assertEqual(cards[0]["name"], "示例文档.WPS")
        self.assertFalse(v._unmatched_file_status(rows, cards))
        rows[-2]["text"] = "Alice：[文件] 示例文档.wps"
        self.assertFalse(v._unmatched_file_status(rows, []))

    def test_document_is_not_imported_as_a_picture_and_an_unnamed_image_is_verified(self):
        from contextlib import nullcontext
        original = self.received / "Sample.wps"
        original.write_bytes(b"not a picture")
        picture = self.received / "untitled"
        v.Image.new("RGB", (32, 32), "red").save(picture, format="PNG")
        with patch.object(self.cap, "_copy_menu", side_effect=lambda *a: nullcontext((12, 13, {}))), \
                patch.object(v, "wait_clipboard_media", side_effect=[("files",[original]),("files",[picture])]):
            native = v.VisualWeChatCapturer.try_right_click_copy
            with self.assertRaisesRegex(v.CaptureInputError, "不匹配"):
                native(self.cap, 7, 168, 123)
            self.assertFalse(self.cap.captured_files)
            self.assertTrue(native(self.cap, 7, 168, 123))
            self.assertEqual(len(self.cap.captured_files), 1)

    def test_only_successful_card_statuses_are_removed_from_final_transcript(self):
        rows = [item("Plan.wps", 92, 158), item("1KB", 92, 185), item("未下载", 150, 185),
                item("这份资料还未下载", 92, 283)]
        doc = [dict(row, gy=row["cy"]+300, gy2=row["y2"]+300) for row in rows]
        cards = self.cap.detect_file_cards_in_page([dict(row,source_row=orig) for row,orig in zip(rows,doc)])
        self.assertIn("未下载", self.cap.format_popup_rows(doc, 576, {}).splitlines()[1])
        path = self.received / "Plan.wps"
        path.write_bytes(b"x" * 1024)
        self.cap.try_right_click_copy.side_effect = lambda *a, **kw: self.cap.add_captured_file(path)
        self.assertTrue(self.collect(cards)["ok"])
        self.assertEqual(self.cap.format_popup_rows(doc, 576, {}).splitlines(),
                         ["Plan.wps", "1KB", "这份资料还未下载"])

    def test_unfamiliar_file_download_never_clicks_open_or_copy(self):
        menu = [dict(hwnd=88, cls="Qt51514QWindowToolSaveBits")]
        v.wg.IsWindowVisible = lambda h: False
        fc = dict(card("Plan.step", label="1KB未下载"), inferred=True)
        trigger = v.VisualWeChatCapturer._trigger_file_card_download
        for actions in (["打开", "复制"], ["下载", "接收"], ["下载文件"], ["Download"]):
            self.cap.ocr_crop = Mock(return_value=[item(name, 10, 20) for name in actions])
            with patch.multiple(v, send_click=Mock(), enum_wechat_windows=Mock(side_effect=[[], [], menu] + [[]]*15),
                                grab_window=Mock(return_value=(self.rect, self.image)),
                                wp=SimpleNamespace(GetWindowThreadProcessId=lambda h: (11, 32)),
                                save_clipboard=Mock(side_effect=AssertionError)):
                if len(actions) == 1:
                    self.assertEqual(trigger(self.cap, 7, self.rect, fc), ("started", None))
                    self.assertEqual(v.send_click.call_count, 2)
                    self.assertEqual(v.send_click.call_args.kwargs["owner"], (7, 88))
                else:
                    with self.assertRaisesRegex(v.CaptureInputError, "下载选项"):
                        trigger(self.cap, 7, self.rect, fc)
                    self.assertEqual(v.send_click.call_count, 1)
                self.assertTrue(v.send_click.call_args_list[0].kwargs["right"])

    def test_timeout_when_image_is_never_copyable(self):
        bubble=dict(x1=93,x2=270,y1=140,y2=360,cx=181,cy=250,w=177,h=220)
        self.set_frame(self.image)
        self.cap.ocr_crop=Mock(return_value=[])
        self.cap.detect_visual_image_bubbles=Mock(return_value=[bubble])
        self.cap.handle_page_media_and_files(7,self.rect,self.image,[],0,set(),[])
        self.assertTrue(self.cap.result["incomplete"])
        self.assertEqual(self.cap.try_right_click_copy.call_count,5)
        self.assertFalse(self.cap.finalize_result("record")["ok"])

    def test_complete_repaint_with_slow_ocr_is_not_network_timeout(self):
        loaded = self.image.copy()
        cv2.rectangle(loaded, (88,180), (358,335), (69,27,97), -1)
        self.set_frame(loaded)
        def recognize(*args, **kwargs):
            self.clock.sleep(11.1)
            return self.items
        self.cap.ocr_crop = Mock(side_effect=recognize)
        frame, items = self.cap.settle_record_page(7,self.rect,self.image,self.items,74,714,timeout=3)
        self.assertFalse(self.cap.result["incomplete"])
        self.assertTrue(np.array_equal(frame,loaded))
        self.assertEqual(items,self.items)
        self.cap.ocr_crop.assert_called_once()
        self.assertGreaterEqual(v.grab_window_painted.call_count,3)
        v.send_wheel.assert_not_called()

    def test_delayed_paint_can_change_again_during_recognition(self):
        midway, loaded = self.image.copy(), self.image.copy()
        midway[200:260,100:250] = 100
        loaded[200:315,100:250] = 140
        def recognize(img, **kw):
            self.clock.sleep(9)
            return self.items+[item("图片加载中…" if self.clock.now < 25 else "可读取",95,215)]
        def capture(*args, **kw):
            frame = self.image if self.clock.now < 13 else (midway if self.clock.now < 18 else loaded)
            return self.rect,frame
        self.cap.ocr_crop = Mock(side_effect=recognize)
        v.grab_window_painted.side_effect = capture
        frame, items = self.cap.settle_record_page(7,self.rect,self.image,self.items,74,714)
        self.assertFalse(self.cap.result["incomplete"])
        self.assertEqual(items[-1]["text"],"可读取")
        self.assertTrue(np.array_equal(frame,loaded))
        v.send_wheel.assert_not_called()
        self.assertEqual(self.cap.ocr_crop.call_count,2)

    def test_loading_with_percent_never_counts_as_content(self):
        frame = self.image.copy()
        frame[151:173,160:180] = 70
        self.set_frame(frame)
        rows = self.items+[item("正在加载图片 75%",97,183)]
        self.cap.settle_record_page(7,self.rect,frame,rows,74,714,timeout=1.3)
        self.assertTrue(self.cap.result["incomplete"])
        self.assertLess(self.clock.now,2)
        v.send_wheel.assert_not_called()

    def test_transient_unpainted_window_recovers_without_scrolling(self):
        loaded=self.image.copy()
        loaded[150:260,90:255]=120
        v.wg.GetWindowRect=lambda h:self.rect
        v.grab_window_painted.side_effect=[(None,None),(None,None),(self.rect,loaded),(self.rect,loaded),(self.rect,loaded)]
        self.cap.ocr_crop=Mock(return_value=self.items)
        result, _=self.cap.settle_record_page(7,self.rect,self.image,self.items,74,714)
        self.assertTrue(np.array_equal(result,loaded))
        self.assertFalse(self.cap.result["incomplete"])
        v.send_wheel.assert_not_called()

    def test_recheck_focus_after_slow_ocr_before_using_the_rows(self):
        frame=self.image.copy()
        frame[156:241,88:255]=120
        self.set_frame(frame)
        def switch(*a, **kw):
            v.wg.GetForegroundWindow=lambda:9
            self.clock.sleep(11)
            return self.items
        self.cap.ocr_crop=Mock(side_effect=switch)
        _,items=self.cap.settle_record_page(7,self.rect,self.image,self.items,74,714)
        self.assertTrue(self.cap.result["incomplete"])
        self.assertIn("切换",self.cap.result["warning"])
        self.assertFalse(items)
        self.cap.try_right_click_copy.assert_not_called()

    def test_no_wait_or_extra_ocr_when_page_is_already_complete(self):
        self.set_frame(self.image)
        self.cap.ocr_crop=Mock(side_effect=AssertionError("static page"))
        rows=self.items+[item("已加载的正文",100,155)]
        _,accepted=self.cap.settle_record_page(7,self.rect,self.image,rows,74,714)
        self.assertEqual(rows,accepted)
        self.assertEqual(self.clock.now,0)
        self.assertEqual(v.grab_window_painted.call_count,1)

    def test_retries_only_same_page_after_delayed_repaint(self):
        for i in range(1,31):
            dark=self.image.copy()
            cv2.rectangle(dark,(80,180),(250,353),(10,10,170),-1)
            t=self.clock.now+i*.18
            self.cap.ocr_crop=Mock(return_value=self.items)
            v.grab_window_painted.side_effect=lambda *a,**kw:(self.rect,self.image if self.clock.now<t else dark)
            got,_=self.cap.settle_record_page(7,self.rect,self.image,self.items,74,714)
            self.assertTrue(np.array_equal(got,dark))
            self.assertFalse(self.cap.result["incomplete"])
            self.cap.ocr_crop.assert_called_once()

if __name__=="__main__":
    unittest.main()
