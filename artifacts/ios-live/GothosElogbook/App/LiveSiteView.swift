import SwiftUI
import UIKit
import WebKit

struct DownloadedFile: Identifiable {
    let id = UUID()
    let url: URL
}

struct LiveSiteView: View {
    @Binding var downloadedFile: DownloadedFile?
    @State private var isLoading = true
    @State private var errorMessage: String?
    @State private var downloadError: String?
    @State private var reloadID = 0

    var body: some View {
        ZStack {
            LiveSiteWebView(
                downloadedFile: $downloadedFile,
                isLoading: $isLoading,
                errorMessage: $errorMessage,
                downloadError: $downloadError
            )

            if isLoading && errorMessage == nil {
                ProgressView("Loading E-Logbook…")
                    .padding(18)
                    .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 14))
            }

            if let errorMessage {
                VStack(spacing: 14) {
                    Text("Couldn't connect")
                        .font(.system(size: 21, weight: .semibold, design: .serif))
                        .foregroundStyle(Color(red: 0.086, green: 0.298, blue: 0.224))
                    Text(errorMessage)
                        .font(.system(size: 15))
                        .multilineTextAlignment(.center)
                        .foregroundStyle(.secondary)
                    Button("Try again") {
                        self.errorMessage = nil
                        reloadID += 1
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(Color(red: 0.086, green: 0.298, blue: 0.224))
                }
                .padding(24)
            }
        }
        .id(reloadID)
        .background(Color.white)
        .alert("Download failed", isPresented: Binding(
            get: { downloadError != nil },
            set: { if !$0 { downloadError = nil } }
        )) {
            Button("OK", role: .cancel) { downloadError = nil }
        } message: {
            Text(downloadError ?? "The document couldn't be downloaded.")
        }
    }
}

private struct LiveSiteWebView: UIViewRepresentable {
    @Binding var downloadedFile: DownloadedFile?
    @Binding var isLoading: Bool
    @Binding var errorMessage: String?
    @Binding var downloadError: String?

    private let homepage = URL(string: "https://www.elogbookgothos.in/")!

    func makeCoordinator() -> Coordinator {
        Coordinator { url in
            downloadedFile = DownloadedFile(url: url)
        } onLoadingChanged: { isLoading in
            self.isLoading = isLoading
        } onLoadFailed: { message in
            errorMessage = message
        } onDownloadFailed: { message in
            downloadError = message
        }
    }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = []

        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.allowsBackForwardNavigationGestures = true
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        let refreshControl = UIRefreshControl()
        refreshControl.addTarget(context.coordinator, action: #selector(Coordinator.refresh(_:)), for: .valueChanged)
        webView.scrollView.refreshControl = refreshControl
        context.coordinator.webView = webView
        webView.load(URLRequest(url: homepage))
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {}

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
        private let onDownloadReady: (URL) -> Void
        private let onLoadingChanged: (Bool) -> Void
        private let onLoadFailed: (String) -> Void
        private let onDownloadFailed: (String) -> Void
        private var downloadLocations: [ObjectIdentifier: URL] = [:]
        weak var webView: WKWebView?

        init(
            onDownloadReady: @escaping (URL) -> Void,
            onLoadingChanged: @escaping (Bool) -> Void,
            onLoadFailed: @escaping (String) -> Void,
            onDownloadFailed: @escaping (String) -> Void
        ) {
            self.onDownloadReady = onDownloadReady
            self.onLoadingChanged = onLoadingChanged
            self.onLoadFailed = onLoadFailed
            self.onDownloadFailed = onDownloadFailed
        }

        @objc func refresh(_ sender: UIRefreshControl) {
            webView?.reload()
        }

        func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
            onLoadingChanged(true)
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            webView.scrollView.refreshControl?.endRefreshing()
            onLoadingChanged(false)
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            handleLoadFailure(error, in: webView)
        }

        func webView(
            _ webView: WKWebView,
            didFailProvisionalNavigation navigation: WKNavigation!,
            withError error: Error
        ) {
            handleLoadFailure(error, in: webView)
        }

        private func handleLoadFailure(_ error: Error, in webView: WKWebView) {
            webView.scrollView.refreshControl?.endRefreshing()
            onLoadingChanged(false)
            guard (error as NSError).code != NSURLErrorCancelled else { return }
            onLoadFailed("Check your internet connection, then try again.")
        }

        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationAction: WKNavigationAction,
            decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
        ) {
            if #available(iOS 14.5, *), navigationAction.shouldPerformDownload {
                decisionHandler(.download)
            } else {
                decisionHandler(.allow)
            }
        }

        @available(iOS 14.5, *)
        func webView(
            _ webView: WKWebView,
            navigationAction: WKNavigationAction,
            didBecome download: WKDownload
        ) {
            download.delegate = self
        }

        func webView(
            _ webView: WKWebView,
            requestMediaCapturePermissionFor origin: WKSecurityOrigin,
            initiatedByFrame frame: WKFrameInfo,
            type: WKMediaCaptureType,
            decisionHandler: @escaping (WKPermissionDecision) -> Void
        ) {
            let allowedHosts = ["www.elogbookgothos.in", "elogbookgothos.in"]
            guard origin.protocol == "https", allowedHosts.contains(origin.host) else {
                decisionHandler(.deny)
                return
            }

            decisionHandler(.prompt)
        }

        func webView(
            _ webView: WKWebView,
            createWebViewWith configuration: WKWebViewConfiguration,
            for navigationAction: WKNavigationAction,
            windowFeatures: WKWindowFeatures
        ) -> WKWebView? {
            guard navigationAction.targetFrame == nil else { return nil }
            webView.load(navigationAction.request)
            return nil
        }

        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationResponse: WKNavigationResponse,
            decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
        ) {
            guard navigationResponse.isForMainFrame else {
                decisionHandler(.allow)
                return
            }

            guard #available(iOS 14.5, *) else {
                decisionHandler(.allow)
                return
            }

            let response = navigationResponse.response
            let disposition = (response as? HTTPURLResponse)?
                .value(forHTTPHeaderField: "Content-Disposition")?
                .lowercased() ?? ""
            let isPDF = response.mimeType?.lowercased() == "application/pdf"
                || response.url?.pathExtension.lowercased() == "pdf"

            if disposition.contains("attachment") || isPDF {
                decisionHandler(.download)
            } else {
                decisionHandler(.allow)
            }
        }

        @available(iOS 14.5, *)
        func webView(
            _ webView: WKWebView,
            navigationResponse: WKNavigationResponse,
            didBecome download: WKDownload
        ) {
            download.delegate = self
        }

        @available(iOS 14.5, *)
        func download(
            _ download: WKDownload,
            decideDestinationUsing response: URLResponse,
            suggestedFilename: String,
            completionHandler: @escaping (URL?) -> Void
        ) {
            do {
                let fileManager = FileManager.default
                let documents = fileManager.urls(for: .documentDirectory, in: .userDomainMask)[0]
                let directory = documents.appendingPathComponent("Downloads", isDirectory: true)
                try fileManager.createDirectory(at: directory, withIntermediateDirectories: true)

                let safeFilename = URL(fileURLWithPath: suggestedFilename).lastPathComponent
                let baseName = safeFilename.isEmpty ? "Elogbook-document.pdf" : safeFilename
                let destination = uniqueDestination(in: directory, filename: baseName)
                downloadLocations[ObjectIdentifier(download)] = destination
                completionHandler(destination)
            } catch {
                onDownloadFailed("Couldn't prepare the document for saving. Try downloading it again.")
                completionHandler(nil)
            }
        }

        @available(iOS 14.5, *)
        func downloadDidFinish(_ download: WKDownload) {
            guard let fileURL = downloadLocations.removeValue(forKey: ObjectIdentifier(download)) else {
                return
            }
            onDownloadReady(fileURL)
        }

        @available(iOS 14.5, *)
        func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
            downloadLocations.removeValue(forKey: ObjectIdentifier(download))
            onDownloadFailed("The document couldn't be downloaded. Try again from E-Logbook.")
        }

        private func uniqueDestination(in directory: URL, filename: String) -> URL {
            let candidate = directory.appendingPathComponent(filename, isDirectory: false)
            guard FileManager.default.fileExists(atPath: candidate.path) else { return candidate }

            let source = URL(fileURLWithPath: filename)
            let stem = source.deletingPathExtension().lastPathComponent
            let ext = source.pathExtension
            let uniqueName = ext.isEmpty
                ? "\(stem)-\(UUID().uuidString)"
                : "\(stem)-\(UUID().uuidString).\(ext)"
            return directory.appendingPathComponent(uniqueName, isDirectory: false)
        }
    }
}

struct ActivityShareSheet: UIViewControllerRepresentable {
    let activityItems: [Any]

    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: activityItems, applicationActivities: nil)
    }

    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}
