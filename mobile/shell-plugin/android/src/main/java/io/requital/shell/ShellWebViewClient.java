package io.requital.shell;

import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;

/** A page that cannot be reached shows the app's own screen, never the browser's error. */
class ShellWebViewClient extends BridgeWebViewClient {

    private final ShellPlugin shell;
    private final Bridge bridge;

    ShellWebViewClient(Bridge bridge, ShellPlugin shell) {
        super(bridge);
        this.bridge = bridge;
        this.shell = shell;
    }

    @Override
    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        // A frame stays a frame: the theme builder's preview shows the shop inside the page.
        if (!request.isForMainFrame() && String.valueOf(request.getUrl().getScheme()).startsWith("http")) return false;
        return super.shouldOverrideUrlLoading(view, request);
    }

    @Override
    public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
        super.onReceivedError(view, request, error);
        if (request.isForMainFrame()) shell.showStart("offline", request.getUrl());
    }

    @Override
    public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
        super.onReceivedHttpError(view, request, response);
        // A 404 is a real page of ours; only a server that is down is not.
        if (request.isForMainFrame() && response.getStatusCode() >= 500) shell.showStart("server", request.getUrl());
    }

    @Override
    public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
        super.onRenderProcessGone(view, detail);
        // Android took the page's memory back: build the screen again instead of closing.
        bridge.getActivity().recreate();
        return true;
    }
}
