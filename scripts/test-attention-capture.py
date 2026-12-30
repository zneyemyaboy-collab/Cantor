"""Synthetic layout fixtures only. Does not touch any desktop application."""
import importlib.util
from io import StringIO
import json
import unittest
from pathlib import Path
from unittest.mock import patch, Mock
from contextlib import nullcontext
import numpy as np

spec = importlib.util.spec_from_file_location("attention", Path(__file__).with_name("capture-attention.py"))
a = importlib.util.module_from_spec(spec)
spec.loader.exec_module(a)


def frame(source="wechat", count=3, selected=None, header=False, scale=1.25):
    wx=source=="wechat"
    px=lambda n:round(n*scale)
    image=np.full((px(705),px(640),3),250,dtype=np.uint8)
    left=px(67 if wx else 55)
    right=left+px(245)
    image[:,:left]=221
    image[:,right]=190
    pin,normal=a.COLORS[source]
    image[:,left:right]=normal
    start=px(80 if wx else 92)
    if header:
        image[start:start+px(36),left:right]=(239,238,255)
        start+=px(36)
    for i in range(9):
        y=start+round(i*(65 if wx else 64)*scale)
        h=px(65 if wx else 64)
        if i<count:
            image[y:y+h,left:right]=pin
        if i==selected:
            image[y:y+h,left:right]=(112,172,21)
        image[y+px(14):y+px(47),left+px(15):left+px(31)]=32
        image[y+px(13):y+px(22),left+px(63):left+px(98)]=48
        image[y+px(36):y+px(48),left+px(63):left+px(132)]=92
    return image


class CaptureTests(unittest.TestCase):
    class Win:
        WS_THICKFRAME=1
        WS_MINIMIZEBOX=2
        WS_EX_TOPMOST=8
        GWL_STYLE=10
        GWL_EXSTYLE=11
        GW_OWNER=12
        SWP_NOACTIVATE=16
        SWP_NOMOVE=32
        SWP_NOSIZE=64
        SWP_NOOWNERZORDER=128
        SWP_SHOWWINDOW=256
        HWND_BOTTOM=123
        SW_SHOWNOACTIVATE=4

    def window(self):
        w=Mock()
        w.GetClassName.return_value="Qt51514QWindowIcon"
        w.GetWindowText.return_value="微信"
        w.GetWindow.return_value=0
        w.GetWindowLong.side_effect=lambda h,k:3 if k==10 else 0
        w.GetWindowRect.return_value=(0,0,199,34)
        w.GetWindowPlacement.return_value=(0,2,(0,0),(0,0),(0,0,877,803))
        w.GetForegroundWindow.return_value=31
        w.IsWindowVisible.return_value=True
        w.IsWindowEnabled.return_value=True
        w.IsIconic.return_value=True
        return w
    def test_minimized_wechat_uses_restore_rect_without_activation(self):
        w=self.window()
        self.assertEqual(a.wechat_candidate(w,self.Win,42),(True,True,42))
        w.ShowWindow.side_effect=lambda *args:setattr(w.IsIconic,'return_value',False)
        self.assertTrue(a.restore_wechat(w,self.Win,42))
        w.ShowWindow.assert_called_once_with(42,self.Win.SW_SHOWNOACTIVATE)
        for call in w.SetWindowPos.call_args_list:
            self.assertEqual(call.args[1],self.Win.HWND_BOTTOM)
            self.assertTrue(call.args[-1] & self.Win.SWP_NOACTIVATE)
    def test_wechat_never_moves_normal_or_foreground_or_disabled_window(self):
        for fn,result in [("IsIconic",False),("GetForegroundWindow",42),("IsWindowEnabled",False)]:
            w=self.window()
            getattr(w,fn).return_value=result
            a.restore_wechat(w,self.Win,42)
            w.ShowWindow.assert_not_called()
            w.SetWindowPos.assert_not_called()
    def test_wechat_ignores_auxiliary_windows(self):
        w=self.window()
        w.GetWindowLong.side_effect=None
        w.GetWindowLong.return_value=self.Win.WS_MINIMIZEBOX
        self.assertIsNone(a.wechat_candidate(w,self.Win,42))
        for fn,result in [("GetWindowText","示例对话"),("GetWindow",99),("GetClassName","Other")]:
            w=self.window()
            getattr(w,fn).return_value=result
            self.assertIsNone(a.wechat_candidate(w,self.Win,42))
    def test_hidden_wechat_is_never_forced_visible_with_a_stale_frame(self):
        for iconic in (True,False):
            w=self.window()
            w.IsIconic.return_value=iconic
            w.IsWindowVisible.return_value=False
            self.assertFalse(a.restore_wechat(w,self.Win,42))
            w.ShowWindow.assert_not_called()
            w.SetWindowPos.assert_not_called()

    def test_wechat_closed_during_restore_does_not_reappear(self):
        w=self.window()
        w.IsWindowVisible.side_effect=[True,False]
        self.assertFalse(a.restore_wechat(w,self.Win,42))
        w.ShowWindow.assert_not_called()
        self.assertFalse(w.SetWindowPos.call_args.args[-1] & self.Win.SWP_SHOWWINDOW)
        self.assertTrue(w.SetWindowPos.call_args.args[-1] & self.Win.SWP_NOACTIVATE)
    def test_wechat_scrolled_strip_requires_real_geometry(self):
        for scale in (1,1.25,1.5):
            img=frame(count=4,scale=scale)
            scroll=round(75*scale)
            top=round(80*scale)
            img[top:-scroll]=img[top+scroll:].copy()
            self.assertTrue(a.wechat_chat_strip(img,scale))
            self.assertFalse(a.wechat_chat_strip(255-img,scale))
            self.assertFalse(a.wechat_chat_strip(np.zeros_like(img),scale))
            self.assertFalse(a.wechat_chat_strip(img[:,:240],scale))
    def test_only_nudge_known_background_list_after_user_idle(self):
        self.Win.WM_MOUSEWHEEL=522
        w=self.window()
        w.IsIconic.return_value=False
        w.GetWindowRect.return_value=(100,80,977,883)
        p=Mock()
        p.GetWindowThreadProcessId.side_effect=lambda h:(2,11 if h==42 else 22)
        self.assertFalse(a.nudge_list(w,self.Win,p,42,{11},1,lambda _:False))
        self.assertFalse(a.nudge_list(w,self.Win,p,42,{11,22},1,lambda _:True))
        w.GetForegroundWindow.return_value=42
        self.assertFalse(a.nudge_list(w,self.Win,p,42,{11},1,lambda _:True))
        w.PostMessage.assert_not_called()
        w.GetForegroundWindow.return_value=31
        self.assertTrue(a.nudge_list(w,self.Win,p,42,{11},1,lambda _:True))
        w.PostMessage.assert_called_once_with(42,522,720<<16,(248<<16)|219)
        w.ShowWindow.assert_not_called()
        w.SetWindowPos.assert_not_called()
    def test_private_pipe_processes_only_requested_sources_then_stops(self):
        calls=[]
        def collect(sources, tray, include, previous, engines):
            calls.append((sources,tray,include,previous,id(engines)))
            return {s:{"status":"ok"} for s in sources}
        incoming=StringIO('{"wechat":true,"tray":true}\n{"qq":true,"tray":true,"previous":{"qq":"x"}}\n{}\n{"qq":true}\n')
        out=StringIO()
        a.serve_pipe(incoming,out,collect)
        self.assertEqual([c[:4] for c in calls],[(["wechat"],False,True,{}),(["qq"],True,True,{"qq":"x"})])
        self.assertEqual(calls[0][4],calls[1][4])
        self.assertEqual([list(json.loads(row)) for row in out.getvalue().splitlines()],[["wechat"],["qq"]])
    def test_ordinary_rows_never_included(self):
        for source in a.SOURCES:
            for scale in (1,1.25,1.5):
                for header in ([True,False] if source=="qq" else [False]):
                    status,boxes=a.bands(frame(source,header=header,scale=scale),source,scale)
                    self.assertEqual((status,len(boxes)),("ok",3))
    def test_selection_needs_evidence(self):
        self.assertEqual(len(a.bands(frame(selected=1),"wechat",1.25)[1]),3)
        for scale in (1,1.25,1.5):
            for pins in (3,4):
                state,boxes=a.bands(frame(count=pins,selected=3,scale=scale),"wechat",scale)
                self.assertEqual((state,len(boxes)),("partial",3))
                self.assertTrue(all(not b[-1] and b[3]<=round(275*scale)+1 for b in boxes))
            self.assertEqual(a.bands(frame(count=1,selected=0,scale=scale),"wechat",scale)[1],[])
            limited=frame(selected=3,scale=scale)[:round(350*scale)]
            self.assertEqual(a.bands(limited,"wechat",scale)[1],[])
    def test_boundary_excludes_selection_and_preserves_unobserved_heads(self):
        img=frame(selected=3)
        rows=[{"name":str(i),"preview":"sample","uncertain":False} for i in range(3)]
        with patch.object(a,"window_frame",return_value=nullcontext(("ok",img,1.25))), \
             patch.object(a,"read_rows",return_value=rows) as read:
            result=a.capture(["wechat"],False,True,{},{"ocr":object()})["wechat"]
            self.assertEqual(len(read.call_args.args[1]),3)
            self.assertEqual(result["status"],"partial")
            self.assertEqual(result["recognized"],3)
            self.assertLess(result["recognized"],result["count"])
    def test_qq_ordinary_highlight_keeps_only_proven_pins(self):
        for scale in (1,1.25,1.5):
            px=lambda n:round(n*scale)
            for header in (False,True):
                image=frame("qq",4,header=header,scale=scale)
                top=px((128 if header else 92)+64*4)
                row=image[top+px(2):top+px(62),px(59):px(295)]
                row[(row==245).all(axis=2)]=226
                status,boxes=a.bands(image,"qq",scale)
                self.assertEqual((status,len(boxes)),("partial",4))
                self.assertTrue(all(b[3]<=top+1 for b in boxes))
                self.assertFalse(a.bands(image[:top+px(70)],"qq",scale)[1])
                row[(row==226).all(axis=2)]=212
                self.assertFalse(a.bands(image,"qq",scale)[1])
    def test_qq_inset_highlight_requires_another_pinned_row_and_keeps_text_dark(self):
        for scale in (1,1.25,1.5):
            px=lambda n:round(n*scale)
            for header in (True,False):
                for index in (0,1,2,3):
                    image=frame("qq",3,header=header,scale=scale)
                    top=px((128 if header else 92)+64*index)
                    row=image[top+px(2):top+px(62),px(59):px(295)]
                    row[(row==235).all(axis=2)|(row==245).all(axis=2)]=217
                    status,boxes=a.bands(image,"qq",scale)
                    if index<=1:
                        self.assertEqual((status,len(boxes)),("ok",3))
                        self.assertFalse(boxes[index][-1])
                    else:
                        self.assertEqual(boxes,[])
    def test_blank_missing_divider_unbounded_or_no_pins(self):
        self.assertEqual(a.bands(frame(count=0),"wechat",1.25),("no_pins",[]))
        self.assertEqual(a.bands(np.zeros_like(frame()),"wechat",1.25),("blank",[]))
        self.assertFalse(a.bands(frame(count=9),"wechat",1.25)[1])
        self.assertFalse(a.bands(frame()[:,:320],"wechat",1.25)[1])
    def test_wrong_theme_or_offset(self):
        self.assertFalse(a.bands(255-frame(),"wechat",1.25)[1])
        self.assertFalse(a.bands(np.roll(frame(),20,axis=0),"wechat",1.25)[1])
    def test_short_unreadable_preview_and_duplicate_titles(self):
        image=frame()
        _,boxes=a.bands(image,"wechat",1.25)
        def fake(img,**_):
            return ([["示例",.99]] if img.shape[1]<65 else [["幻觉",.11]]),None
        result=a.read_rows(image,boxes[:1],1.25,fake)
        self.assertEqual(result,[{"name":"示例","preview":"[预览无法辨认]","uncertain":True}])
        self.assertEqual(a.read_rows(image,boxes,1.25,fake),[])
    def test_clipped_wechat_ellipsis_only(self):
        for scale in (1,1.25,1.5):
            image=frame(scale=scale)
            _,boxes=a.bands(image,"wechat",scale)
            def capture(preview,source="wechat"):
                results=iter(["示例..",preview])
                return a.read_rows(image,boxes[:1],scale,lambda *args,**kwargs:([[next(results),.99]],None),source)[0]
            self.assertEqual(capture("收到..")["preview"],"收到..")
            _,top,right,end,_=boxes[0]
            mid=(top+end)//2
            image[mid+5:mid+12,right-14:right-6]=70
            first=capture("今天15点前确..")
            self.assertEqual(first,capture("今天15点前确..."))
            self.assertEqual(first["name"],"示例..")
            self.assertNotEqual(first,capture("今天16点前确..."))
            self.assertEqual(capture("改到308室")["preview"],"改到308室")
            self.assertEqual(capture("今天15点前确..","qq")["preview"],"今天15点前确..")
            self.assertEqual(capture("请各位确认明天的安排， …."),capture("请各位确认明天的安排：…."))
            self.assertNotEqual(capture("请各位确认明天的安排， …."),capture("请各位确认后天的安排：…."))
            self.assertNotEqual(capture("请各位确认时间为下午15：…."),capture("请各位确认时间为下午15，…."))


    def test_cache_is_text_exact_and_no_cached_negative(self):
        image=frame()
        _,boxes=a.bands(image,"wechat",1.25)
        cache={}
        engine=Mock(side_effect=[([["甲",.99]],None),([["预览一",.99]],None),([["预览二",.99]],None)])
        def read():
            return a.read_rows(image,boxes[:1],1.25,engine,"wechat",cache)
        first=read()
        self.assertEqual(read(),first)
        self.assertEqual(engine.call_count,2)
        left,top,right,end,_=boxes[0]
        image[(top+end)//2+4,left+3,1]^=1
        self.assertEqual(read()[0]["preview"],"预览二")
        self.assertEqual(engine.call_count,3)
        engine.side_effect=None
        engine.return_value=([],None)
        image[(top+end)//2+4,left+3,1]^=1
        self.assertTrue(read()[0]["uncertain"])
        self.assertFalse(cache)
        self.assertEqual(read(),[])
        self.assertEqual(engine.call_count,6)

    def test_uncertain_row_does_not_freeze_next_poll(self):
        img=frame()
        rows=[dict(name=str(n),preview="暂时无法读取",uncertain=True) for n in range(3)]
        with patch.object(a,"window_frame",return_value=nullcontext(("ok",img,1.25))), \
             patch.object(a,"read_rows",return_value=rows):
            got=a.capture(["wechat"],False,True,{},{"ocr":object()})["wechat"]
            self.assertNotIn("signature",got)
            self.assertEqual(got["readable"],0)

if __name__=="__main__":
    unittest.main()
