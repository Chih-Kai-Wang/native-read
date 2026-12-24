package com.chihkaiwang.nativeread

import android.annotation.SuppressLint
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Bitmap
import android.net.Uri
import android.os.Bundle
import android.os.SystemClock
import android.view.ViewGroup
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.style.TextAlign
import androidx.core.content.IntentCompat
import androidx.webkit.ScriptHandler
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.chihkaiwang.nativeread.ui.theme.NativeReadIcons
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.webkit.WebViewAssetLoader
import com.chihkaiwang.nativeread.ui.theme.NativeReadTheme
import kotlinx.coroutines.delay
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

// A PDF handed over by another app: content:// or file:// for a file, http(s):// for a shared link.
data class IncomingPdf(val uri: Uri, val seq: Int)

class MainActivity : ComponentActivity() {

    private lateinit var syncStore: SyncStore
    private var selectedTab by mutableIntStateOf(0)
    private var urlInput by mutableStateOf("https://www.kaggle.com/")
    private var activeUrl by mutableStateOf("https://www.kaggle.com/")
    private var navigationSeq by mutableIntStateOf(1)
    private var pendingAutoStart by mutableStateOf(false)
    private var translateTriggerSeq by mutableIntStateOf(0)
    private var goBackSeq by mutableIntStateOf(0)
    private var reloadSeq by mutableIntStateOf(0)
    private var displayMode by mutableStateOf("replace")
    private var modeTriggerSeq by mutableIntStateOf(0)
    private var isConfigured by mutableStateOf(false)
    private var bannerMessage by mutableStateOf<String?>(null)
    private var bannerIsError by mutableStateOf(false)
    private var pdfReloadSeq by mutableIntStateOf(1)
    private var incomingPdf by mutableStateOf<IncomingPdf?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        syncStore = SyncStore(applicationContext)
        refreshStoreState()
        handleIncomingIntent(intent)

        setContent {
            NativeReadTheme {
                NativeReadMobileShell(
                    syncStore = syncStore,
                    selectedTab = selectedTab,
                    onSelectTab = { selectedTab = it },
                    urlInput = urlInput,
                    onUrlInputChange = { urlInput = it },
                    activeUrl = activeUrl,
                    navigationSeq = navigationSeq,
                    pendingAutoStart = pendingAutoStart,
                    onConsumeAutoStart = { pendingAutoStart = false },
                    onNavigateUrl = { raw, autoTranslate ->
                        navigateToUrl(raw, autoTranslate)
                    },
                    translateTriggerSeq = translateTriggerSeq,
                    onTapTranslate = {
                        if (!isConfigured) {
                            showBanner("還沒有翻譯設定，請先從電腦匯入，或自己填 API Key。", isError = true)
                            selectedTab = 2
                        } else {
                            translateTriggerSeq += 1
                        }
                    },
                    goBackSeq = goBackSeq,
                    onTapBack = { goBackSeq += 1 },
                    reloadSeq = reloadSeq,
                    onTapReload = { reloadSeq += 1 },
                    displayMode = displayMode,
                    modeTriggerSeq = modeTriggerSeq,
                    onSelectMode = { mode ->
                        displayMode = mode
                        syncStore.setDisplayMode(mode) // the page may still be loading and reads it from here
                        modeTriggerSeq += 1
                    },
                    isConfigured = isConfigured,
                    onSettingsUpdated = { msg ->
                        refreshStoreState()
                        pdfReloadSeq += 1
                        if (msg != null) showBanner(msg, isError = false)
                    },
                    bannerMessage = bannerMessage,
                    bannerIsError = bannerIsError,
                    onDismissBanner = { bannerMessage = null },
                    onErrorBanner = { msg -> showBanner(msg, isError = true) },
                    pdfReloadSeq = pdfReloadSeq,
                    incomingPdf = incomingPdf,
                )
            }
        }
    }

    private fun openPdf(source: Uri) {
        incomingPdf = IncomingPdf(source, (incomingPdf?.seq ?: 0) + 1)
        selectedTab = 1
    }

    // Handled here so that turning the phone or switching to dark mode never reloads the page
    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        enableEdgeToEdge()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingIntent(intent)
    }

    private fun refreshStoreState() {
        val obj = syncStore.loadSettingsJson()
        isConfigured = syncStore.isConfigured(obj)
        displayMode = obj.optString("displayMode", "replace")
    }

    private fun showBanner(text: String, isError: Boolean) {
        bannerMessage = text
        bannerIsError = isError
    }

    private fun navigateToUrl(raw: String, autoTranslate: Boolean) {
        var cleaned = raw.trim()
        if (cleaned.isEmpty()) return
        if (!cleaned.contains("://")) {
            cleaned = "https://$cleaned"
        }
        val parsed = runCatching { Uri.parse(cleaned) }.getOrNull()
        val scheme = parsed?.scheme?.lowercase().orEmpty()
        if (parsed == null || (scheme != "http" && scheme != "https") || parsed.host.isNullOrBlank()) {
            showBanner("請輸入有效的 http:// 或 https:// 網址", isError = true)
            return
        }
        urlInput = parsed.toString()
        activeUrl = parsed.toString()
        pendingAutoStart = autoTranslate
        navigationSeq += 1
        selectedTab = 0
    }

    private fun handleIncomingIntent(intent: Intent?) {
        if (intent == null) return
        val action = intent.action
        val data = intent.data

        if (action == Intent.ACTION_VIEW && data != null) {
            val abs = data.toString()
            if (abs.contains("nr_sync=")) {
                if (syncStore.importSyncToken(abs)) {
                    refreshStoreState()
                    pdfReloadSeq += 1
                    showBanner("已從電腦匯入設定", isError = false)
                }
            }
            if (data.scheme.equals("nativeread", ignoreCase = true) && data.host.equals("open", ignoreCase = true)) {
                val targetUrl = data.getQueryParameter("url").orEmpty()
                if (targetUrl.isNotBlank()) {
                    navigateToUrl(targetUrl, autoTranslate = isConfigured)
                }
                return
            }
            if (data.scheme.equals("nativeread", ignoreCase = true)) {
                selectedTab = if (isConfigured) 0 else 2
                return
            }
            if (intent.type == "application/pdf" || abs.lowercase().endsWith(".pdf")) {
                openPdf(data)
                return
            }
        }

        if (action == Intent.ACTION_SEND) {
            val type = intent.type.orEmpty()
            if (type == "application/pdf") {
                val file = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)
                if (file != null) openPdf(file) else selectedTab = 1
                return
            }
            val sharedText = intent.getStringExtra(Intent.EXTRA_TEXT).orEmpty()
            val urlMatch = Regex("""https?://[^\s<>"']+""").find(sharedText)
            if (urlMatch != null) {
                val sharedUrl = urlMatch.value.trimEnd('.', ',', ';', ')', ']')
                if (sharedUrl.lowercase().contains(".pdf")) {
                    openPdf(Uri.parse(sharedUrl))
                } else {
                    navigateToUrl(sharedUrl, autoTranslate = isConfigured)
                    if (!isConfigured) {
                        showBanner("網頁已開啟。先到「設定」匯入翻譯設定，就能翻譯。", isError = true)
                    }
                }
            }
        }
    }
}

// Keeps its content composed while another tab is shown; off screen it takes no touches.
@Composable
private fun TabPane(visible: Boolean, content: @Composable () -> Unit) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .then(if (visible) Modifier else Modifier.offset(x = 20000.dp).clearAndSetSemantics { }),
    ) { content() }
}

@Composable
private fun NativeReadMobileShell(
    syncStore: SyncStore,
    selectedTab: Int,
    onSelectTab: (Int) -> Unit,
    urlInput: String,
    onUrlInputChange: (String) -> Unit,
    activeUrl: String,
    navigationSeq: Int,
    pendingAutoStart: Boolean,
    onConsumeAutoStart: () -> Unit,
    onNavigateUrl: (String, Boolean) -> Unit,
    translateTriggerSeq: Int,
    onTapTranslate: () -> Unit,
    goBackSeq: Int,
    onTapBack: () -> Unit,
    reloadSeq: Int,
    onTapReload: () -> Unit,
    displayMode: String,
    modeTriggerSeq: Int,
    onSelectMode: (String) -> Unit,
    isConfigured: Boolean,
    onSettingsUpdated: (String?) -> Unit,
    bannerMessage: String?,
    bannerIsError: Boolean,
    onDismissBanner: () -> Unit,
    onErrorBanner: (String) -> Unit,
    pdfReloadSeq: Int,
    incomingPdf: IncomingPdf?,
) {
    var webStatusText by remember { mutableStateOf("就緒") }
    var isTranslating by remember { mutableStateOf(false) }
    var pdfOpened by remember { mutableStateOf(false) }

    Scaffold(
        modifier = Modifier.fillMaxSize(),
        bottomBar = {
            NavigationBar {
                NavigationBarItem(
                    selected = selectedTab == 0,
                    onClick = { onSelectTab(0) },
                    icon = { Icon(NativeReadIcons.Web, contentDescription = null) },
                    label = { Text("網頁", maxLines = 1) },
                )
                NavigationBarItem(
                    selected = selectedTab == 1,
                    onClick = { onSelectTab(1) },
                    icon = { Icon(NativeReadIcons.Pdf, contentDescription = null) },
                    label = { Text("PDF", maxLines = 1) },
                )
                NavigationBarItem(
                    selected = selectedTab == 2,
                    onClick = { onSelectTab(2) },
                    icon = { Icon(NativeReadIcons.Settings, contentDescription = null) },
                    label = { Text("設定", maxLines = 1) },
                )
            }
        },
    ) { innerPadding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding),
        ) {
            if (bannerMessage != null) {
                val bannerInk = if (bannerIsError) MaterialTheme.colorScheme.onTertiaryContainer else MaterialTheme.colorScheme.onPrimaryContainer
                LaunchedEffect(bannerMessage, bannerIsError) {
                    if (!bannerIsError) {
                        delay(5000)
                        onDismissBanner()
                    }
                }
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(if (bannerIsError) MaterialTheme.colorScheme.tertiaryContainer else MaterialTheme.colorScheme.primaryContainer)
                        .padding(horizontal = 14.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text(
                        text = bannerMessage,
                        color = bannerInk,
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier.weight(1f),
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    TextButton(onClick = onDismissBanner) {
                        Text("關閉", color = bannerInk)
                    }
                }
            }

            Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
                // Both web views stay alive, so switching tabs never reloads the page or the PDF.
                TabPane(visible = selectedTab == 0) {
                    WebTranslatorTab(
                        syncStore = syncStore,
                        urlInput = urlInput,
                        onUrlInputChange = onUrlInputChange,
                        activeUrl = activeUrl,
                        navigationSeq = navigationSeq,
                        pendingAutoStart = pendingAutoStart,
                        onConsumeAutoStart = onConsumeAutoStart,
                        onNavigateUrl = onNavigateUrl,
                        translateTriggerSeq = translateTriggerSeq,
                        onTapTranslate = onTapTranslate,
                        goBackSeq = goBackSeq,
                        onTapBack = onTapBack,
                        isVisible = selectedTab == 0,
                        reloadSeq = reloadSeq,
                        onTapReload = onTapReload,
                        displayMode = displayMode,
                        modeTriggerSeq = modeTriggerSeq,
                        onSelectMode = onSelectMode,
                        isConfigured = isConfigured,
                        onGoSettings = { onSelectTab(2) },
                        webStatusText = webStatusText,
                        isTranslating = isTranslating,
                        onStatusChanged = { translating, status ->
                            isTranslating = translating
                            webStatusText = status
                        },
                        onSettingsUpdated = { accepted ->
                            onSettingsUpdated(null)
                            if (!accepted) onErrorBanner("服務商、API 網址和 API Key 請到 App 的「設定」修改")
                        },
                    )

                }
                if (selectedTab == 1) pdfOpened = true
                if (pdfOpened) {
                    TabPane(visible = selectedTab == 1) {
                        PdfReaderTab(
                            syncStore = syncStore,
                            pdfReloadSeq = pdfReloadSeq,
                            incomingPdf = incomingPdf,
                        )
                    }
                }
                if (selectedTab == 2) {
                    SyncSettingsTab(
                        syncStore = syncStore,
                        isConfigured = isConfigured,
                        settingsSeq = pdfReloadSeq,
                        onSettingsUpdated = onSettingsUpdated,
                        onErrorBanner = onErrorBanner,
                    )
                }
            }
        }
    }
}

@Composable
private fun ModePicker(selected: String, onSelect: (String) -> Unit) {
    Row(
        modifier = Modifier
            .height(40.dp)
            .clip(MaterialTheme.shapes.small)
            .border(1.dp, MaterialTheme.colorScheme.outlineVariant, MaterialTheme.shapes.small)
            .selectableGroup(),
    ) {
        listOf("replace" to "譯文", "bilingual" to "對照", "original" to "原文").forEach { (id, label) ->
            val isOn = selected == id
            Box(
                modifier = Modifier
                    .fillMaxHeight()
                    .background(if (isOn) MaterialTheme.colorScheme.primaryContainer else Color.Transparent)
                    .selectable(selected = isOn, role = Role.RadioButton, onClick = { onSelect(id) })
                    .padding(horizontal = 12.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    label,
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = if (isOn) FontWeight.SemiBold else FontWeight.Normal,
                    color = if (isOn) MaterialTheme.colorScheme.onPrimaryContainer else MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
private fun WebTranslatorTab(
    syncStore: SyncStore,
    urlInput: String,
    onUrlInputChange: (String) -> Unit,
    activeUrl: String,
    navigationSeq: Int,
    pendingAutoStart: Boolean,
    onConsumeAutoStart: () -> Unit,
    onNavigateUrl: (String, Boolean) -> Unit,
    translateTriggerSeq: Int,
    onTapTranslate: () -> Unit,
    goBackSeq: Int,
    onTapBack: () -> Unit,
    isVisible: Boolean,
    reloadSeq: Int,
    onTapReload: () -> Unit,
    displayMode: String,
    modeTriggerSeq: Int,
    onSelectMode: (String) -> Unit,
    isConfigured: Boolean,
    onGoSettings: () -> Unit,
    webStatusText: String,
    isTranslating: Boolean,
    onStatusChanged: (Boolean, String) -> Unit,
    onSettingsUpdated: (Boolean) -> Unit,
) {
    val context = LocalContext.current
    val userscriptBody = remember {
        runCatching {
            context.assets.open("nativeread.user.js").bufferedReader().use { it.readText() }
        }.getOrDefault("")
    }

    var webViewRef by remember { mutableStateOf<WebView?>(null) }
    var lastNavSeq by remember { mutableIntStateOf(0) }
    var lastTranslateSeq by remember { mutableIntStateOf(0) }
    var lastModeSeq by remember { mutableIntStateOf(0) }
    var lastBackSeq by remember { mutableIntStateOf(0) }
    var lastReloadSeq by remember { mutableIntStateOf(0) }

    val focusManager = LocalFocusManager.current
    // The web view is created once, so it must not capture the value of that first composition.
    val autoStartWanted = rememberUpdatedState(pendingAutoStart)
    var autoStartUntil by remember { mutableLongStateOf(0L) }
    var canGoBack by remember { mutableStateOf(false) }
    BackHandler(enabled = isVisible && canGoBack) { onTapBack() }

    val bridge = remember {
        NativeReadBridge(
            syncStore = syncStore,
            webViewProvider = { webViewRef },
            onSettingsSaved = onSettingsUpdated,
        )
    }

    LaunchedEffect(Unit) {
        while (true) {
            delay(800)
            val wv = webViewRef ?: continue
            wv.evaluateJavascript(
                "typeof globalThis.__NATIVEREAD_GET_STATE__==='function'?JSON.stringify(globalThis.__NATIVEREAD_GET_STATE__()):''",
            ) { result ->
                if (result.isNullOrBlank() || result == "null" || result == "\"\"") return@evaluateJavascript
                val decoded = runCatching { JSONObject("{\"v\":$result}").optString("v", "") }.getOrDefault("")
                if (decoded.isBlank()) return@evaluateJavascript
                val obj = runCatching { JSONObject(decoded) }.getOrNull() ?: return@evaluateJavascript
                val translating = obj.optBoolean("isTranslating", false)
                val done = obj.optInt("totalTranslated", 0)
                val total = obj.optInt("totalDetected", 0)
                val err = obj.optString("lastErrorMsg", "")
                val status = when {
                    err.isNotEmpty() -> err
                    translating -> "翻譯中 $done/$total"
                    done > 0 -> "已譯 $done 段"
                    else -> "就緒"
                }
                onStatusChanged(translating, status)
            }
        }
    }

    Column(modifier = Modifier.fillMaxSize()) {
        Surface(modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    IconButton(onClick = onTapBack, enabled = canGoBack) {
                        Icon(NativeReadIcons.Back, contentDescription = "上一頁")
                    }
                    BasicTextField(
                        value = urlInput,
                        onValueChange = onUrlInputChange,
                        singleLine = true,
                        modifier = Modifier.weight(1f),
                        textStyle = MaterialTheme.typography.bodyMedium.copy(color = MaterialTheme.colorScheme.onSurface),
                        cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Go),
                        keyboardActions = KeyboardActions(
                            onGo = {
                                focusManager.clearFocus()
                                onNavigateUrl(urlInput, false)
                            },
                        ),
                        decorationBox = { field ->
                            Box(
                                modifier = Modifier
                                    .height(44.dp)
                                    .background(MaterialTheme.colorScheme.surfaceVariant, MaterialTheme.shapes.small)
                                    .padding(horizontal = 12.dp),
                                contentAlignment = Alignment.CenterStart,
                            ) {
                                if (urlInput.isEmpty()) {
                                    Text("輸入網址", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                }
                                field()
                            }
                        },
                    )
                    IconButton(onClick = onTapReload) {
                        Icon(NativeReadIcons.Reload, contentDescription = "重新載入")
                    }
                }

                Spacer(modifier = Modifier.height(8.dp))

                Row(
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Button(
                        onClick = onTapTranslate,
                        shape = MaterialTheme.shapes.small,
                        contentPadding = PaddingValues(horizontal = 18.dp),
                    ) {
                        Text(if (isTranslating) "重新翻譯" else "翻譯", maxLines = 1)
                    }
                    ModePicker(displayMode, onSelectMode)
                    Text(
                        text = webStatusText,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        textAlign = TextAlign.End,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                }

                if (!isConfigured) {
                    Spacer(modifier = Modifier.height(4.dp))
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(MaterialTheme.colorScheme.tertiaryContainer, MaterialTheme.shapes.small)
                            .clickable { onGoSettings() }
                            .padding(horizontal = 10.dp, vertical = 6.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            "還沒有翻譯設定，點這裡匯入",
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onTertiaryContainer,
                        )
                    }
                }
            }
        }

        AndroidView(
            // Until its first page is drawn a web view paints white over everything around it
            modifier = Modifier.weight(1f).fillMaxWidth().clipToBounds(),
            factory = { ctx ->
                WebView(ctx).apply {
                    layoutParams = ViewGroup.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT,
                    )
                    settings.javaScriptEnabled = true
                    settings.domStorageEnabled = true
                    settings.useWideViewPort = true
                    settings.loadWithOverviewMode = true
                    settings.builtInZoomControls = true
                    settings.displayZoomControls = false
                    addJavascriptInterface(bridge, "NRAndroidBridge")
                    webViewClient = object : WebViewClient() {
                        override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
                            super.onPageStarted(view, url, favicon)
                            bridge.rotateNonce()
                        }

                        override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
                            super.doUpdateVisitedHistory(view, url, isReload)
                            canGoBack = view.canGoBack()
                        }

                        // intent:, mailto: and app links would only show an error page in here
                        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                            val scheme = request.url.scheme?.lowercase()
                            if (scheme == "http" || scheme == "https") return false
                            if (request.hasGesture() && (scheme == "mailto" || scheme == "tel")) {
                                runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, request.url)) }
                            }
                            return true
                        }

                        override fun onPageFinished(view: WebView, url: String?) {
                            super.onPageFinished(view, url)
                            if (!url.isNullOrBlank() && url != "about:blank") {
                                onUrlInputChange(url)
                            }
                            if (userscriptBody.isNotEmpty()) {
                                // A shared address may still redirect, so the pages right after it start too.
                                if (autoStartWanted.value) {
                                    onConsumeAutoStart()
                                    autoStartUntil = SystemClock.elapsedRealtime() + 8000
                                }
                                val autoStart = SystemClock.elapsedRealtime() < autoStartUntil
                                val script = bridge.buildInjectionScript(autoStart, userscriptBody)
                                view.evaluateJavascript(script, null)
                                onStatusChanged(autoStart, if (autoStart) "自動翻譯啟動中..." else "就緒")
                            }
                        }
                    }
                    webViewRef = this
                    lastNavSeq = navigationSeq
                    loadUrl(activeUrl)
                }
            },
            update = { wv ->
                webViewRef = wv
                if (lastNavSeq != navigationSeq) {
                    lastNavSeq = navigationSeq
                    wv.loadUrl(activeUrl)
                }
                if (lastBackSeq != goBackSeq) {
                    lastBackSeq = goBackSeq
                    if (wv.canGoBack()) wv.goBack()
                }
                if (lastReloadSeq != reloadSeq) {
                    lastReloadSeq = reloadSeq
                    wv.reload()
                }
                if (lastTranslateSeq != translateTriggerSeq) {
                    lastTranslateSeq = translateTriggerSeq
                    wv.evaluateJavascript(
                        "if(typeof globalThis.__NATIVEREAD_RELOAD_SETTINGS__==='function'){Promise.resolve(globalThis.__NATIVEREAD_RELOAD_SETTINGS__()).then(function(){if(typeof globalThis.__NATIVEREAD_TRANSLATE_NOW__==='function')globalThis.__NATIVEREAD_TRANSLATE_NOW__();});}else if(typeof globalThis.__NATIVEREAD_TRANSLATE_NOW__==='function'){globalThis.__NATIVEREAD_TRANSLATE_NOW__();}",
                        null,
                    )
                }
                if (lastModeSeq != modeTriggerSeq) {
                    lastModeSeq = modeTriggerSeq
                    val clean = if (displayMode == "bilingual" || displayMode == "original") displayMode else "replace"
                    wv.evaluateJavascript(
                        "if(typeof globalThis.__NATIVEREAD_SET_MODE__==='function')globalThis.__NATIVEREAD_SET_MODE__('$clean');",
                        null,
                    )
                }
            },
        )
    }

    DisposableEffect(Unit) {
        onDispose {
            webViewRef?.destroy()
            webViewRef = null
        }
    }
}

private const val READER_ORIGIN = "https://appassets.androidplatform.net"

private fun settingsSeedJs(syncStore: SyncStore): String? {
    val rawJson = syncStore.loadRawJson() ?: return null
    return "try{localStorage.setItem(${JSONObject.quote(SyncStore.SETTINGS_KEY)},${JSONObject.quote(rawJson)});}catch(_){}"
}

// Called on a WebView worker thread
private fun downloadForReader(address: String): WebResourceResponse {
    fun failed(status: Int) = WebResourceResponse("text/plain", "utf-8", status, "Download failed", emptyMap(), null)
    var target = address
    repeat(6) {
        if (SyncStore.originOf(target).isEmpty()) return failed(400)
        val conn = runCatching {
            (URL(target).openConnection() as HttpURLConnection).apply {
                connectTimeout = 15000
                readTimeout = 15000
                instanceFollowRedirects = false // followed here, because http -> https is not followed by itself
                setRequestProperty("Accept", "application/pdf,*/*")
            }
        }.getOrNull() ?: return failed(400)
        val status = runCatching { conn.responseCode }.getOrDefault(0)
        val next = conn.getHeaderField("Location")
        if (status in 300..399 && next != null) {
            conn.disconnect()
            target = runCatching { URL(URL(target), next).toString() }.getOrDefault("")
            return@repeat
        }
        if (status !in 200..299) return failed(if (status in 400..599) status else 502)
        return WebResourceResponse(conn.contentType?.substringBefore(';') ?: "application/pdf", null, conn.inputStream)
    }
    return failed(508)
}

// Before the reader's own scripts run, so it starts with the right provider.
private fun seedSettings(webView: WebView, syncStore: SyncStore): ScriptHandler? =
    settingsSeedJs(syncStore)?.let { WebViewCompat.addDocumentStartJavaScript(webView, it, setOf(READER_ORIGIN)) }

@SuppressLint("SetJavaScriptEnabled")
@Composable
private fun PdfReaderTab(
    syncStore: SyncStore,
    pdfReloadSeq: Int,
    incomingPdf: IncomingPdf?,
) {
    val context = LocalContext.current
    val currentPdf = rememberUpdatedState(incomingPdf)
    fun readerUrl(pdf: IncomingPdf?): String {
        val page = "$READER_ORIGIN/assets/pwa/index.html"
        val uri = pdf?.uri ?: return page
        val isLink = uri.scheme == "http" || uri.scheme == "https"
        // The name after the slash is only what the reader shows as the title
        val name = Uri.encode((uri.lastPathSegment ?: "").substringAfterLast('/').removeSuffix(".pdf").ifBlank { "PDF" })
        val src = if (isLink) uri.toString() else "$READER_ORIGIN/incoming/${pdf.seq}/$name.pdf"
        return "$page?src=${Uri.encode(src)}"
    }
    val assetLoader = remember {
        WebViewAssetLoader.Builder()
            .addPathHandler("/incoming/") {
                val file = currentPdf.value?.uri
                val stream = file?.let { uri -> runCatching { context.contentResolver.openInputStream(uri) }.getOrNull() }
                if (stream != null) WebResourceResponse("application/pdf", null, stream)
                else WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), null)
            }
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(context))
            .build()
    }
    var filePathCallback by remember { mutableStateOf<ValueCallback<Array<Uri>>?>(null) }
    val fileChooserLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.StartActivityForResult(),
    ) { result ->
        val uris = WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
        filePathCallback?.onReceiveValue(uris)
        filePathCallback = null
    }

    var lastPdfSeq by remember { mutableIntStateOf(0) }
    var lastIncomingSeq by remember { mutableIntStateOf(0) }
    val canSeedEarly = remember { WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT) }
    val seedHandle = remember { mutableStateOf<ScriptHandler?>(null) }
    var pdfWebView by remember { mutableStateOf<WebView?>(null) }

    AndroidView(
        modifier = Modifier.fillMaxSize().clipToBounds(),
        factory = { ctx ->
            WebView(ctx).apply {
                settings.javaScriptEnabled = true
                settings.domStorageEnabled = true
                settings.allowFileAccess = false
                // Lets a model server on the home network (http) answer; only the reader's own page loads here
                settings.mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
                webChromeClient = object : WebChromeClient() {
                    override fun onShowFileChooser(
                        webView: WebView?,
                        callback: ValueCallback<Array<Uri>>?,
                        params: FileChooserParams?,
                    ): Boolean {
                        filePathCallback?.onReceiveValue(null)
                        filePathCallback = callback
                        val chooser = runCatching { params?.createIntent() }.getOrNull()
                            ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                                type = "application/pdf"
                                addCategory(Intent.CATEGORY_OPENABLE)
                            }
                        fileChooserLauncher.launch(chooser)
                        return true
                    }
                }
                webViewClient = object : WebViewClient() {
                    override fun shouldInterceptRequest(
                        view: WebView,
                        request: WebResourceRequest,
                    ): WebResourceResponse? {
                        val url = request.url
                        if (url.toString().startsWith("$READER_ORIGIN/remote-pdf?")) {
                            return downloadForReader(url.getQueryParameter("u").orEmpty())
                        }
                        return assetLoader.shouldInterceptRequest(url)
                    }

                    // The reader holds the API key, so only its own page may load here.
                    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                        if (request.url.toString().startsWith("$READER_ORIGIN/")) return false
                        runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, request.url)) }
                        return true
                    }

                    override fun onPageFinished(view: WebView, url: String?) {
                        super.onPageFinished(view, url)
                        if (canSeedEarly) return
                        val seed = settingsSeedJs(syncStore) ?: return
                        view.evaluateJavascript("$seed window.dispatchEvent(new Event('nativeread:native-settings'));", null)
                    }
                }
                if (canSeedEarly) seedHandle.value = seedSettings(this, syncStore)
                pdfWebView = this
                lastPdfSeq = pdfReloadSeq
                lastIncomingSeq = incomingPdf?.seq ?: 0
                loadUrl(readerUrl(incomingPdf))
            }
        },
        update = { wv ->
            pdfWebView = wv
            if (lastPdfSeq != pdfReloadSeq) {
                lastPdfSeq = pdfReloadSeq
                if (canSeedEarly) {
                    seedHandle.value?.remove()
                    seedHandle.value = seedSettings(wv, syncStore)
                }
                // Not a reload: an open PDF stays where it is
                settingsSeedJs(syncStore)?.let {
                    wv.evaluateJavascript("$it window.dispatchEvent(new Event('nativeread:native-settings'));", null)
                }
            }
            if (incomingPdf != null && lastIncomingSeq != incomingPdf.seq) {
                lastIncomingSeq = incomingPdf.seq
                wv.loadUrl(readerUrl(incomingPdf))
            }
        },
    )

    DisposableEffect(Unit) {
        onDispose {
            pdfWebView?.destroy()
            pdfWebView = null
        }
    }
}

@Composable
private fun SyncSettingsTab(
    syncStore: SyncStore,
    isConfigured: Boolean,
    settingsSeq: Int,
    onSettingsUpdated: (String?) -> Unit,
    onErrorBanner: (String) -> Unit,
) {
    val context = LocalContext.current
    val initial = remember(isConfigured) { syncStore.loadSettingsJson() }
    var syncInput by remember { mutableStateOf("") }
    var providerId by remember { mutableStateOf(initial.optString("providerId", "gemini")) }
    var protocol by remember { mutableStateOf(initial.optString("protocol", "gemini")) }
    var baseUrl by remember { mutableStateOf(initial.optString("baseUrl", "https://generativelanguage.googleapis.com/v1beta")) }
    var apiKey by remember { mutableStateOf(initial.optString("apiKey", "")) }
    var modelName by remember { mutableStateOf(initial.optString("model", "gemini-3.5-flash-lite")) }
    var targetLang by remember { mutableStateOf(initial.optString("targetLang", "zh-TW")) }
    var providerMenuExpanded by remember { mutableStateOf(false) }
    var langMenuExpanded by remember { mutableStateOf(false) }

    LaunchedEffect(isConfigured, settingsSeq) {
        val fresh = syncStore.loadSettingsJson()
        providerId = fresh.optString("providerId", "gemini")
        protocol = fresh.optString("protocol", "gemini")
        baseUrl = fresh.optString("baseUrl", baseUrl)
        apiKey = fresh.optString("apiKey", "")
        modelName = fresh.optString("model", "")
        targetLang = fresh.optString("targetLang", "zh-TW")
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Card(
            colors = CardDefaults.cardColors(
                containerColor = if (isConfigured) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.tertiaryContainer,
            ),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(
                    text = if (isConfigured) "翻譯設定已就緒" else "還沒有翻譯設定",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                )
                Text(
                    text = if (isConfigured) {
                        "${SyncStore.presetFor(providerId).label}，${modelName.ifBlank { "還沒選模型" }}，翻譯成${SyncStore.TARGET_LANGUAGES.firstOrNull { it.first == targetLang }?.second ?: targetLang}"
                    } else {
                        "在電腦版 NativeRead 的「手機同步」產生 QR Code，用手機相機掃描就會匯入。"
                    },
                    style = MaterialTheme.typography.bodySmall,
                )
            }
        }

        Card(modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("從電腦匯入", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                Button(
                    onClick = {
                        val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                        val clip = cm.primaryClip?.getItemAt(0)?.coerceToText(context)?.toString().orEmpty()
                        if (clip.isBlank()) {
                            onErrorBanner("剪貼簿是空的，請先從電腦複製同步連結。")
                        } else if (syncStore.importSyncToken(clip)) {
                            onSettingsUpdated("已從剪貼簿匯入設定")
                        } else {
                            onErrorBanner("剪貼簿裡不是同步連結，請在電腦上重新複製。")
                        }
                    },
                    shape = MaterialTheme.shapes.small,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text("從剪貼簿匯入")
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    OutlinedTextField(
                        value = syncInput,
                        onValueChange = { syncInput = it },
                        singleLine = true,
                        modifier = Modifier.weight(1f),
                        placeholder = { Text("或貼上同步連結") },
                    )
                    OutlinedButton(
                        shape = MaterialTheme.shapes.small,
                        onClick = {
                            if (syncStore.importSyncToken(syncInput)) {
                                syncInput = ""
                                onSettingsUpdated("已匯入設定")
                            } else {
                                onErrorBanner("這不是有效的同步連結，請在電腦上重新複製。")
                            }
                        },
                    ) {
                        Text("匯入")
                    }
                }
            }
        }

        Card(modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("自己填寫", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)

                Box {
                    OutlinedButton(onClick = { providerMenuExpanded = true }, shape = MaterialTheme.shapes.small, modifier = Modifier.fillMaxWidth()) {
                        Text("服務商：${SyncStore.presetFor(providerId).label}")
                    }
                    DropdownMenu(expanded = providerMenuExpanded, onDismissRequest = { providerMenuExpanded = false }) {
                        SyncStore.PRESETS.forEach { preset ->
                            DropdownMenuItem(
                                text = { Text(preset.label) },
                                onClick = {
                                    providerMenuExpanded = false
                                    providerId = preset.id
                                    protocol = preset.protocol
                                    val saved = syncStore.loadSettingsJson().optJSONObject("providerProfiles")?.optJSONObject(preset.id)
                                    baseUrl = saved?.optString("baseUrl").orEmpty().ifBlank { preset.baseUrl }
                                    modelName = saved?.optString("model").orEmpty().ifBlank { preset.defaultModel }
                                    // Never the previous provider's key
                                    apiKey = saved?.optString("apiKey").orEmpty()
                                },
                            )
                        }
                    }
                }

                OutlinedTextField(
                    value = baseUrl,
                    onValueChange = { baseUrl = it },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                    label = { Text("API 網址") },
                )

                OutlinedTextField(
                    value = apiKey,
                    onValueChange = { apiKey = it },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                    label = { Text("API Key") },
                    visualTransformation = PasswordVisualTransformation(),
                )

                OutlinedTextField(
                    value = modelName,
                    onValueChange = { modelName = it },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                    label = { Text("模型名稱") },
                )

                Box {
                    val langLabel = SyncStore.TARGET_LANGUAGES.firstOrNull { it.first == targetLang }?.second ?: targetLang
                    OutlinedButton(onClick = { langMenuExpanded = true }, shape = MaterialTheme.shapes.small, modifier = Modifier.fillMaxWidth()) {
                        Text("翻譯成：$langLabel")
                    }
                    DropdownMenu(expanded = langMenuExpanded, onDismissRequest = { langMenuExpanded = false }) {
                        SyncStore.TARGET_LANGUAGES.forEach { (id, label) ->
                            DropdownMenuItem(
                                text = { Text(label) },
                                onClick = {
                                    langMenuExpanded = false
                                    targetLang = id
                                },
                            )
                        }
                    }
                }

                Button(
                    onClick = {
                        syncStore.saveManual(providerId, protocol, baseUrl, apiKey, modelName, targetLang)
                            .onSuccess { onSettingsUpdated("設定已儲存") }
                            .onFailure { onErrorBanner("${it.message}") }
                    },
                    shape = MaterialTheme.shapes.small,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text("儲存設定")
                }
            }
        }
    }
}
