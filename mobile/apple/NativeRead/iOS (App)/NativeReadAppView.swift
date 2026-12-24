//
//  NativeReadAppView.swift
//  iOS (App)
//
//  1-Tap iOS NativeRead App:
//   - Tab 1: Built-in original-layout WebView translator (WKContentWorld.defaultClient + URLSession XHR bridge)
//   - Tab 2: Safari Native Extension quick-enable & readiness status
//   - Tab 3: Zero-typing QR / Clipboard #nr_sync & direct model settings (shared with Safari Extension)
//

#if os(iOS)
import Combine
import Foundation
import SwiftUI
import UIKit
import WebKit

@MainActor
final class NativeReadAppModel: ObservableObject {
    static let shared = NativeReadAppModel()

    @Published var selectedTab: Int = 0
    @Published var urlInput: String = "https://www.kaggle.com/"
    @Published var targetURL: URL = URL(string: "https://www.kaggle.com/")!
    @Published var navigationID: Int = 1
    @Published var displayMode: String = "replace"
    @Published var pendingAutoStart: Bool = false
    @Published var translateTrigger: Int = 0
    @Published var modeTrigger: Int = 0
    @Published var webGoBackTrigger: Int = 0
    @Published var webCanGoBack: Bool = false
    @Published var webStatusText: String = "就緒"
    @Published var isTranslating: Bool = false

    @Published var isConfigured: Bool = false
    @Published var providerId: String = "gemini"
    @Published var protocolType: String = "gemini"
    @Published var baseUrl: String = ""
    @Published var apiKey: String = ""
    @Published var modelName: String = ""
    @Published var targetLang: String = "zh-TW"

    @Published var syncInput: String = ""
    @Published var bannerText: String? = nil
    @Published var bannerIsError: Bool = false

    private init() {
        reloadFromStore()
    }

    func reloadFromStore() {
        let dict = NativeReadStore.loadSettingsDict()
        providerId = (dict["providerId"] as? String) ?? "gemini"
        let preset = NativeReadStore.preset(for: providerId)
        protocolType = (dict["protocol"] as? String) ?? preset.defaultProtocol
        baseUrl = (dict["baseUrl"] as? String) ?? preset.defaultBaseUrl
        apiKey = (dict["apiKey"] as? String) ?? ""
        modelName = (dict["model"] as? String) ?? preset.defaultModel
        targetLang = (dict["targetLang"] as? String) ?? "zh-TW"
        displayMode = (dict["displayMode"] as? String) ?? "replace"
        isConfigured = NativeReadStore.isConfigured(dict)
    }

    func chooseProvider(_ newId: String) {
        let info = NativeReadStore.preset(for: newId)
        let profiles = NativeReadStore.loadSettingsDict()["providerProfiles"] as? [String: Any]
        let saved = profiles?[newId] as? [String: Any]
        func savedText(_ key: String, _ fallback: String) -> String {
            let text = (saved?[key] as? String) ?? ""
            return text.isEmpty ? fallback : text
        }
        providerId = newId
        protocolType = savedText("protocol", info.defaultProtocol)
        baseUrl = savedText("baseUrl", info.defaultBaseUrl)
        modelName = savedText("model", info.defaultModel)
        apiKey = savedText("apiKey", "") // never the previous provider's key
    }

    func navigateToInput(autoTranslate: Bool = false) {
        var raw = urlInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !raw.isEmpty else { return }
        if !raw.contains("://") {
            raw = "https://" + raw
        }
        guard let url = URL(string: raw),
              let scheme = url.scheme?.lowercased(),
              scheme == "http" || scheme == "https" else {
            showBanner("請輸入有效的 http:// 或 https:// 網址", isError: true)
            return
        }
        urlInput = url.absoluteString
        targetURL = url
        pendingAutoStart = autoTranslate
        navigationID += 1
        selectedTab = 0
    }

    func triggerOneTapTranslate() {
        if !isConfigured {
            showBanner("還沒有翻譯設定，請先從電腦匯入，或自己填 API Key。", isError: true)
            selectedTab = 2
            return
        }
        translateTrigger += 1
    }

    func updateMode(_ mode: String) {
        displayMode = mode
        NativeReadStore.setDisplayMode(mode) // the page may still be loading and reads it from here
        modeTrigger += 1
    }

    func importSyncToken(_ raw: String) {
        if NativeReadStore.importSyncInput(raw) {
            syncInput = ""
            reloadFromStore()
            showBanner("已從電腦匯入設定，Safari 延伸功能也可以用了。", isError: false)
        } else {
            showBanner("這不是有效的同步連結，請在電腦上重新複製。", isError: true)
        }
    }

    func saveManualForm() {
        switch NativeReadStore.saveManual(
            providerId: providerId,
            protocolType: protocolType,
            baseUrl: baseUrl,
            apiKey: apiKey,
            model: modelName,
            targetLang: targetLang
        ) {
        case .success:
            reloadFromStore()
            showBanner("設定已儲存，Safari 延伸功能也會使用。", isError: false)
        case .failure(let err):
            showBanner("" + err.localizedDescription, isError: true)
        }
    }

    func handleIncomingURL(_ url: URL) {
        let abs = url.absoluteString
        if abs.contains("nr_sync=") {
            if NativeReadStore.importSyncInput(abs) {
                reloadFromStore()
                showBanner("已從電腦匯入設定", isError: false)
            }
        }
        if url.scheme?.lowercased() == "nativeread",
           url.host?.lowercased() == "open",
           let comps = URLComponents(url: url, resolvingAgainstBaseURL: false),
           let targetStr = comps.queryItems?.first(where: { $0.name == "url" })?.value,
           let nextUrl = URL(string: targetStr),
           ["http", "https"].contains(nextUrl.scheme?.lowercased() ?? "") {
            urlInput = nextUrl.absoluteString
            targetURL = nextUrl
            pendingAutoStart = true
            navigationID += 1
            selectedTab = 0
        }
    }

    func showBanner(_ text: String, isError: Bool) {
        bannerText = text
        bannerIsError = isError
    }
}

// Same values as shared/ui.css
enum NRColor {
    static let cobalt = Color(red: 0x1F / 255, green: 0x3F / 255, blue: 0xAE / 255)
    static let warn = Color(red: 0x7D / 255, green: 0x51 / 255, blue: 0)
    static let accent = Color(uiColor: UIColor { traits in
        traits.userInterfaceStyle == .dark
            ? UIColor(red: 0xAD / 255, green: 0xC1 / 255, blue: 1, alpha: 1)
            : UIColor(red: 0x1F / 255, green: 0x3F / 255, blue: 0xAE / 255, alpha: 1)
    })
}

struct NativeReadRootView: View {
    @ObservedObject private var model = NativeReadAppModel.shared

    var body: some View {
        VStack(spacing: 0) {
            if let msg = model.bannerText {
                HStack(spacing: 8) {
                    Text(msg)
                        .font(.footnote.weight(.medium))
                        .foregroundStyle(.white)
                        .lineLimit(2)
                    Spacer(minLength: 4)
                    Button {
                        model.bannerText = nil
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .foregroundStyle(.white.opacity(0.85))
                    }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .background(model.bannerIsError ? NRColor.warn : NRColor.cobalt)
                .task(id: msg) {
                    guard !model.bannerIsError else { return }
                    try? await Task.sleep(nanoseconds: 5_000_000_000)
                    if model.bannerText == msg { model.bannerText = nil }
                }
            }

            TabView(selection: $model.selectedTab) {
                BrowserTabView(model: model)
                    .tabItem {
                        Label("網頁", systemImage: "globe")
                    }
                    .tag(0)

                SafariStatusTabView(model: model)
                    .tabItem {
                        Label("Safari", systemImage: "safari")
                    }
                    .tag(1)

                SyncSettingsTabView(model: model)
                    .tabItem {
                        Label("設定", systemImage: "slider.horizontal.3")
                    }
                    .tag(2)
            }
        }
        .tint(NRColor.accent)
    }
}

private struct BrowserTabView: View {
    @ObservedObject var model: NativeReadAppModel
    @FocusState private var urlFocused: Bool

    var body: some View {
        VStack(spacing: 0) {
            VStack(spacing: 8) {
                HStack(spacing: 8) {
                    Button {
                        model.webGoBackTrigger += 1
                    } label: {
                        Image(systemName: "chevron.left")
                            .frame(width: 28, height: 32)
                    }
                    .disabled(!model.webCanGoBack)

                    TextField("輸入網址 (https://...)", text: $model.urlInput)
                        .textFieldStyle(.roundedBorder)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .submitLabel(.go)
                        .focused($urlFocused)
                        .onSubmit {
                            model.navigateToInput(autoTranslate: false)
                        }

                }

                HStack(spacing: 10) {
                    Button {
                        urlFocused = false
                        model.triggerOneTapTranslate()
                    } label: {
                        Text(model.isTranslating ? "翻譯中" : "翻譯")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Color(uiColor: .systemBackground))
                    }
                    .buttonStyle(.borderedProminent)

                    Picker("顯示模式", selection: Binding(
                        get: { model.displayMode },
                        set: { model.updateMode($0) }
                    )) {
                        Text("譯文").tag("replace")
                        Text("對照").tag("bilingual")
                        Text("原文").tag("original")
                    }
                    .pickerStyle(.segmented)
                    .frame(maxWidth: 190)

                    Text(model.webStatusText)
                        .frame(maxWidth: .infinity, alignment: .trailing)
                        .font(.caption.weight(.medium))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }

                if !model.isConfigured {
                    HStack {
                        Text("還沒有翻譯設定")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        Spacer()
                        Button("前往匯入") {
                            model.selectedTab = 2
                        }
                        .font(.caption.weight(.semibold))
                    }
                    .padding(.horizontal, 10)
                    .padding(.vertical, 6)
                    .background(NRColor.warn.opacity(0.14), in: RoundedRectangle(cornerRadius: 8))
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(.bar)

            Divider()

            NativeReadUserscriptWebView(model: model)
                .ignoresSafeArea(edges: .bottom)
        }
    }
}

private struct SafariStatusTabView: View {
    @ObservedObject var model: NativeReadAppModel

    var body: some View {
        NavigationStack {
            List {
                Section {
                    HStack {
                        Image(systemName: model.isConfigured ? "checkmark.seal.fill" : "exclamationmark.triangle.fill")
                            .foregroundStyle(model.isConfigured ? .green : .orange)
                            .font(.title2)
                        VStack(alignment: .leading, spacing: 4) {
                            Text(model.isConfigured ? "翻譯設定已就緒" : "還沒有翻譯設定")
                                .font(.headline)
                            Text("在 Safari 開啟 NativeRead 延伸功能後，任何網頁都能在原位翻譯。")
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                        }
                    }
                    .padding(.vertical, 4)

                    Button {
                        if let url = URL(string: UIApplication.openSettingsURLString) {
                            UIApplication.shared.open(url)
                        }
                    } label: {
                        Label("打開 iOS 設定", systemImage: "gearshape")
                    }
                }

                Section("第一次使用") {
                    Text("1. 先在右側「設定」掃描電腦 QR Code 或貼上同步連結。")
                    Text("2. 打開手機「設定 → App → Safari → 延伸功能 → NativeRead」。")
                    Text("3. 開啟 NativeRead，並將權限設為「允許所有網站」，之後瀏覽 Safari 點一下網址列拼圖圖示即可直接翻譯。")
                }
            }
            .navigationTitle("Safari 延伸功能")
        }
    }
}

private struct SyncSettingsTabView: View {
    @ObservedObject var model: NativeReadAppModel
    @State private var showScanner = false

    var body: some View {
        NavigationStack {
            Form {
                Section("從電腦匯入") {
                    Button {
                        showScanner = true
                    } label: {
                        Label("掃描電腦上的 QR Code", systemImage: "qrcode.viewfinder")
                            .font(.headline)
                    }

                    Button {
                        if let text = UIPasteboard.general.string, !text.isEmpty {
                            model.importSyncToken(text)
                        } else {
                            model.showBanner("剪貼簿是空的，請先從電腦複製同步連結。", isError: true)
                        }
                    } label: {
                        Label("從剪貼簿匯入", systemImage: "doc.on.clipboard")
                    }

                    HStack {
                        TextField("或貼上同步連結", text: $model.syncInput)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                        Button("匯入") {
                            model.importSyncToken(model.syncInput)
                        }
                        .disabled(model.syncInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                }

                Section("自己填寫") {
                    // Only a choice made here fills in the other fields; loading saved settings must not.
                    Picker("服務商", selection: Binding(
                        get: { model.providerId },
                        set: { model.chooseProvider($0) }
                    )) {
                        ForEach(NativeReadStore.presets, id: \.id) { p in
                            Text(p.label).tag(p.id)
                        }
                    }

                    TextField("API 網址", text: $model.baseUrl)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()

                    SecureField("API Key", text: $model.apiKey)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()

                    TextField("模型名稱 (例如 gemini-3.5-flash-lite)", text: $model.modelName)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()

                    Picker("翻譯成", selection: $model.targetLang) {
                        ForEach(NativeReadStore.targetLanguages, id: \.id) { lang in
                            Text(lang.label).tag(lang.id)
                        }
                    }

                    Button {
                        model.saveManualForm()
                    } label: {
                        Text("儲存設定").foregroundStyle(Color(uiColor: .systemBackground))
                    }
                    .buttonStyle(.borderedProminent)
                }
            }
            .navigationTitle("設定")
            .sheet(isPresented: $showScanner) {
                QRScannerSheet { code in
                    model.importSyncToken(code)
                }
            }
        }
    }
}

private struct NativeReadUserscriptWebView: UIViewRepresentable {
    @ObservedObject var model: NativeReadAppModel

    func makeCoordinator() -> Coordinator {
        Coordinator(model: model)
    }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        let controller = WKUserContentController()
        controller.add(context.coordinator, contentWorld: .defaultClient, name: Coordinator.handlerName)
        config.userContentController = controller

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = context.coordinator
        webView.allowsBackForwardNavigationGestures = true
        context.coordinator.webView = webView
        webView.load(URLRequest(url: model.targetURL))
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {
        if context.coordinator.lastNavigationID != model.navigationID {
            context.coordinator.lastNavigationID = model.navigationID
            webView.load(URLRequest(url: model.targetURL))
        }
        if context.coordinator.lastTranslateTrigger != model.translateTrigger {
            context.coordinator.lastTranslateTrigger = model.translateTrigger
            context.coordinator.triggerTranslateInPage()
        }
        if context.coordinator.lastModeTrigger != model.modeTrigger {
            context.coordinator.lastModeTrigger = model.modeTrigger
            context.coordinator.setDisplayModeInPage(model.displayMode)
        }
        if context.coordinator.lastBackTrigger != model.webGoBackTrigger {
            context.coordinator.lastBackTrigger = model.webGoBackTrigger
            if webView.canGoBack {
                webView.goBack()
            }
        }
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
        static let handlerName = "nrBridge"
        static let rateLimitsKey = "kct_rate_limits_v1"

        let model: NativeReadAppModel
        weak var webView: WKWebView?
        var lastNavigationID: Int = 1
        var lastTranslateTrigger: Int = 0
        var lastModeTrigger: Int = 0
        var lastBackTrigger: Int = 0
        private var pollTimer: Timer?
        private var cachedUserscript: String?
        private var activeXhrs: [String: Task<Void, Never>] = [:]

        init(model: NativeReadAppModel) {
            self.model = model
        }

        private func loadUserscriptSource() -> String {
            if let cachedUserscript { return cachedUserscript }
            guard let url = Bundle.main.url(forResource: "nativeread.user", withExtension: "js"),
                  let text = try? String(contentsOf: url, encoding: .utf8) else {
                return ""
            }
            cachedUserscript = text
            return text
        }

        func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
            model.webCanGoBack = webView.canGoBack
            model.webStatusText = "載入網頁中..."
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            model.webCanGoBack = webView.canGoBack
            if let current = webView.url?.absoluteString, current != "about:blank" {
                model.urlInput = current
            }
            let autoStart = model.pendingAutoStart
            model.pendingAutoStart = false
            injectNativeReadRuntime(autoStart: autoStart)
            startStatusPolling()
        }

        private func injectNativeReadRuntime(autoStart: Bool) {
            guard let webView else { return }
            let scriptSource = loadUserscriptSource()
            guard !scriptSource.isEmpty else {
                model.webStatusText = "缺少 nativeread.user.js"
                return
            }
            let rawSettings = NativeReadStore.loadRawJson() ?? ""
            let encodedSettings = String(
                data: (try? JSONSerialization.data(withJSONObject: [rawSettings, UserDefaults.standard.string(forKey: Self.rateLimitsKey) ?? ""])) ?? Data("[\"\"]".utf8),
                encoding: .utf8
            ) ?? "[\"\"]"

            let prelude = """
            (() => {
              if (!globalThis.__NR_NATIVE_BRIDGE_READY__) {
                globalThis.__NR_NATIVE_BRIDGE_READY__ = true;
                const initialArr = \(encodedSettings);
                let cachedRaw = initialArr[0] || '';
                const xhrCallbacks = new Map();
                let nextReqSeq = 1;
                globalThis.__NR_NATIVE_RESOLVE_XHR__ = (reqId, payload) => {
                  const entry = xhrCallbacks.get(reqId);
                  if (!entry) return;
                  if (payload && payload.kind === 'progress') {
                    entry.text = (entry.text || '') + (payload.part || '');
                    entry.onprogress && entry.onprogress({ status: payload.status || 0, responseText: entry.text });
                    return;
                  }
                  xhrCallbacks.delete(reqId);
                  if (payload && payload.kind === 'load') {
                    entry.onload && entry.onload({
                      status: payload.status || 0,
                      statusText: payload.statusText || '',
                      responseText: payload.responseText || '',
                      responseHeaders: payload.retryAfter ? 'retry-after: ' + payload.retryAfter : ''
                    });
                  } else if (payload && payload.kind === 'timeout') {
                    entry.ontimeout && entry.ontimeout();
                  } else {
                    entry.onerror && entry.onerror();
                  }
                };
                let rateLimits = initialArr[1] || '';
                globalThis.GM_getValue = (k, def) => (k === 'kct_settings_v1' ? cachedRaw : k === 'kct_rate_limits_v1' ? rateLimits : '') || def;
                globalThis.GM_setValue = (k, v) => {
                  const raw = typeof v === 'string' ? v : JSON.stringify(v);
                  if (k === 'kct_rate_limits_v1') {
                    rateLimits = raw;
                    window.webkit?.messageHandlers?.nrBridge?.postMessage({ type: 'saveRateLimits', value: raw });
                  }
                  if (k !== 'kct_settings_v1') return;
                  cachedRaw = raw;
                  window.webkit?.messageHandlers?.nrBridge?.postMessage({ type: 'saveSettings', value: cachedRaw });
                };
                globalThis.GM_xmlhttpRequest = (opts) => {
                  const id = 'nr_' + (nextReqSeq++);
                  xhrCallbacks.set(id, { ...opts });
                  window.webkit?.messageHandlers?.nrBridge?.postMessage({
                    type: 'xhr',
                    reqId: id,
                    method: opts?.method || 'POST',
                    url: String(opts?.url || ''),
                    headers: opts?.headers || {},
                    data: typeof opts?.data === 'string' ? opts.data : '',
                    timeout: Number(opts?.timeout || 30000)
                  });
                  return {
                    abort() {
                      xhrCallbacks.delete(id);
                      window.webkit?.messageHandlers?.nrBridge?.postMessage({ type: 'abortXhr', reqId: id });
                    }
                  };
                };
              }
              globalThis.__NATIVEREAD_PREFER_GM_XHR__ = false;
              globalThis.__NATIVEREAD_AUTO_START__ = \(autoStart ? "true" : "false");
            })();
            """

            let fullScript = prelude + "\n" + scriptSource
            webView.evaluateJavaScript(fullScript, in: nil, in: .defaultClient) { [weak self] res in
                if case .failure(let err) = res {
                    self?.model.webStatusText = "注入失敗: \(err.localizedDescription)"
                } else {
                    self?.model.webStatusText = autoStart ? "自動翻譯啟動中..." : "就緒（可一鍵翻譯）"
                }
            }
        }

        func triggerTranslateInPage() {
            guard let webView else { return }
            webView.evaluateJavaScript(
                "if (typeof globalThis.__NATIVEREAD_RELOAD_SETTINGS__ === 'function') { Promise.resolve(globalThis.__NATIVEREAD_RELOAD_SETTINGS__()).then(() => { if (typeof globalThis.__NATIVEREAD_TRANSLATE_NOW__ === 'function') globalThis.__NATIVEREAD_TRANSLATE_NOW__(); }); }",
                in: nil,
                in: .defaultClient,
                completionHandler: nil
            )
            startStatusPolling()
        }

        func setDisplayModeInPage(_ mode: String) {
            guard let webView else { return }
            let clean = mode == "bilingual" || mode == "original" ? mode : "replace"
            webView.evaluateJavaScript(
                "if (typeof globalThis.__NATIVEREAD_SET_MODE__ === 'function') { globalThis.__NATIVEREAD_SET_MODE__('\(clean)'); }",
                in: nil,
                in: .defaultClient,
                completionHandler: nil
            )
        }

        private func startStatusPolling() {
            pollTimer?.invalidate()
            pollTimer = Timer.scheduledTimer(withTimeInterval: 0.7, repeats: true) { [weak self] _ in
                Task { @MainActor in
                    self?.refreshStateFromPage()
                }
            }
        }

        private func refreshStateFromPage() {
            guard let webView else { return }
            webView.evaluateJavaScript(
                "typeof globalThis.__NATIVEREAD_GET_STATE__ === 'function' ? JSON.stringify(globalThis.__NATIVEREAD_GET_STATE__()) : ''",
                in: nil,
                in: .defaultClient
            ) { [weak self] result in
                guard let self,
                      case .success(let val) = result,
                      let str = val as? String,
                      !str.isEmpty,
                      let data = str.data(using: .utf8),
                      let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                    return
                }
                let translating = (obj["isTranslating"] as? Bool) ?? false
                let done = (obj["totalTranslated"] as? Int) ?? 0
                let total = (obj["totalDetected"] as? Int) ?? 0
                let err = (obj["lastErrorMsg"] as? String) ?? ""
                self.model.isTranslating = translating
                if !err.isEmpty {
                    self.model.webStatusText = err
                } else if translating {
                    self.model.webStatusText = "翻譯中 \(done)/\(total)"
                } else if done > 0 {
                    self.model.webStatusText = "已譯 \(done) 段"
                } else {
                    self.model.webStatusText = "就緒"
                }
            }
        }

        func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
            guard let body = message.body as? [String: Any],
                  let msgType = body["type"] as? String else {
                return
            }
            if msgType == "saveSettings", let val = body["value"] as? String {
                _ = NativeReadStore.saveValidatedRawJsonIfNewer(val)
                model.reloadFromStore()
                return
            }
            if msgType == "saveRateLimits", let val = body["value"] as? String, val.utf8.count < 8192 {
                UserDefaults.standard.set(val, forKey: Self.rateLimitsKey)
                return
            }
            if msgType == "abortXhr", let id = body["reqId"] as? String {
                activeXhrs.removeValue(forKey: id)?.cancel()
                return
            }
            if msgType == "xhr" {
                handleNativeXhr(body)
            }
        }

        private func handleNativeXhr(_ body: [String: Any]) {
            let reqId = (body["reqId"] as? String) ?? ""
            let urlStr = (body["url"] as? String) ?? ""
            let method = (body["method"] as? String) ?? "POST"
            let headers = (body["headers"] as? [String: String]) ?? [:]
            let dataStr = (body["data"] as? String) ?? ""
            let timeoutSec = max(5.0, min(60.0, ((body["timeout"] as? Double) ?? 30000.0) / 1000.0))

            guard !reqId.isEmpty,
                  let url = URL(string: urlStr),
                  let scheme = url.scheme?.lowercased(),
                  scheme == "http" || scheme == "https" else {
                emitXhrCallback(reqId: reqId, payload: ["kind": "error"])
                return
            }

            var req = URLRequest(url: url, timeoutInterval: timeoutSec)
            req.httpMethod = method
            for (k, v) in headers {
                req.setValue(v, forHTTPHeaderField: k)
            }
            if !dataStr.isEmpty {
                req.httpBody = dataStr.data(using: .utf8)
            }

            // Hands text over while the answer is still being written, a few times a second.
            activeXhrs[reqId] = Task { [weak self] in
                defer { self?.activeXhrs.removeValue(forKey: reqId) }
                do {
                    let (bytes, response) = try await URLSession.shared.bytes(for: req)
                    let http = response as? HTTPURLResponse
                    let status = http?.statusCode ?? 200
                    var text = ""
                    var waiting = ""
                    var lastSent = Date.distantPast
                    for try await line in bytes.lines {
                        text += line + "\n"
                        waiting += line + "\n"
                        if (200..<300).contains(status), Date().timeIntervalSince(lastSent) >= 0.12 {
                            lastSent = Date()
                            self?.emitXhrCallback(reqId: reqId, payload: ["kind": "progress", "status": status, "part": waiting])
                            waiting = ""
                        }
                    }
                    self?.emitXhrCallback(reqId: reqId, payload: [
                        "kind": "load",
                        "status": status,
                        "statusText": HTTPURLResponse.localizedString(forStatusCode: status),
                        "responseText": text,
                        "retryAfter": http?.value(forHTTPHeaderField: "Retry-After") ?? ""
                    ])
                } catch let urlErr as URLError where urlErr.code == .timedOut {
                    self?.emitXhrCallback(reqId: reqId, payload: ["kind": "timeout"])
                } catch {
                    self?.emitXhrCallback(reqId: reqId, payload: ["kind": "error"])
                }
            }
        }

        private func emitXhrCallback(reqId: String, payload: [String: Any]) {
            guard let webView,
                  let reqData = try? JSONSerialization.data(withJSONObject: [reqId]),
                  let payloadData = try? JSONSerialization.data(withJSONObject: payload),
                  let reqJson = String(data: reqData, encoding: .utf8),
                  let payloadJson = String(data: payloadData, encoding: .utf8) else {
                return
            }
            let js = "if (typeof globalThis.__NR_NATIVE_RESOLVE_XHR__ === 'function') { globalThis.__NR_NATIVE_RESOLVE_XHR__((\(reqJson))[0], \(payloadJson)); }"
            webView.evaluateJavaScript(js, in: nil, in: .defaultClient, completionHandler: nil)
        }
    }
}
#endif
