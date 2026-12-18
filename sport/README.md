# 捞捞体育教练

对着摄像头做动作，实时数个数、指出不规范的地方。画面只在本机内存里，不录、不存、不上传。

| 文件 | 作用 |
|---|---|
| `core.js` | 判断动作（纯计算，没有界面），四端共用 |
| `figure.js` | 示范小人，测试也用它造动作 |
| `index.html` `app.js` `style.css` | 网页版；捞小智打包时由 `grid/scripts/prepare.js` 拷进去 |
| `vendor/pose/` | MediaPipe Pose 0.5.1675469404（Google，Apache-2.0），模型自带，不联网 |
| `miniprogram/` | 微信小程序页（用微信自带的人体检测，不用下载模型） |

测试：`node grid/test/sport.test.js`

## 网页

`https://www.laolaokechengbiao.cn/sport/`，可带参数 `?ex=squat&target=15&voice=0`。
`ex`：squat 深蹲、pushup 俯卧撑、plank 平板支撑、situp 仰卧起坐、lunge 弓步蹲、jack 开合跳、highknee 高抬腿、bridge 臀桥、wallsit 靠墙静蹲、raise 侧平举。

放进 iframe：`<iframe allow="camera *; autoplay *" src="…/sport/?ex=squat">`，过程用 `message` 事件收：
`{ source:"lao-sport", type:"rep"|"say"|"result"|"error", … }`，只有数字和文字，没有画面。

## 手机 App（安卓 WebView）

```kotlin
web.settings.javaScriptEnabled = true
web.settings.domStorageEnabled = true
web.settings.mediaPlaybackRequiresUserGesture = false
web.webChromeClient = object : WebChromeClient() {           // 先申请好系统的 CAMERA 权限；只给自己的网址
    override fun onPermissionRequest(r: PermissionRequest) =
        if (r.origin.host == "www.laolaokechengbiao.cn") r.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) else r.deny()
}
web.addJavascriptInterface(object {
    @JavascriptInterface fun say(t: String) { tts.speak(t, TextToSpeech.QUEUE_FLUSH, null, "sport") }
    @JavascriptInterface fun onEvent(json: String) { /* type == "result" 时存成绩 */ }
}, "LaoSport")
web.loadUrl("https://www.laolaokechengbiao.cn/sport/?ex=squat&target=15")
```

## 微信小程序

网页版不能直接嵌进小程序（小程序的 web-view 里调摄像头不可靠），所以用原生页：把 `miniprogram/` 里 4 个文件和 `core.js` 放进 `pages/sport/`，`app.json` 加 `"pages/sport/coach"`。
小程序后台的隐私保护指引要写明用到摄像头。要真机调试，开发者工具的模拟器里没有人体检测。
