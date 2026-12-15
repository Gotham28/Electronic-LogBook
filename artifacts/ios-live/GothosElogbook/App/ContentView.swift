import SwiftUI

struct ContentView: View {
    @State private var showingIntro = true
    @State private var downloadedFile: DownloadedFile?

    var body: some View {
        Group {
            if showingIntro {
                OwlIntroView {
                    showingIntro = false
                }
            } else {
                LiveSiteView(downloadedFile: $downloadedFile)
                    .sheet(item: $downloadedFile) { file in
                        ActivityShareSheet(activityItems: [file.url])
                    }
            }
        }
        .preferredColorScheme(.light)
    }
}
