import SwiftUI

struct AccountExportView: View {
    private struct Archive: Decodable {
        struct File: Decodable { let format: String; let filename: String }
        let status: String
        let files: [File]
        let period: String
    }
    private struct Reply: Decodable { let archive: Archive }
    private struct LinkReply: Decodable {
        struct Download: Decodable { let url: URL }
        let userDataExportDownload: Download
    }

    @Environment(AppStore.self) private var store
    @Environment(\.openURL) private var openURL
    let owner: String
    let boardName: String
    @State private var archive: Archive?
    @State private var loading = false
    @State private var failure: String?

    var body: some View {
        Form {
            Section {
                switch archive?.status {
                case "ready":
                    ForEach(archive?.files ?? [], id: \.format) { file in
                        Button { download(file.format) } label: {
                            Label(file.filename, systemImage: "arrow.down.doc")
                        }
                    }
                case "generating":
                    Text("Your export is being prepared. You can return here later.")
                case "unavailable":
                    Text("Exports aren’t available for this board.")
                case "not_requested", "failed":
                    Button("Prepare export") { fetch(request: true) }
                default: EmptyView()
                }
                if loading { ProgressView() }
                if let failure { Text(failure).foregroundStyle(.red) }
                Button("Refresh") { fetch(request: false) }
            } header: {
                Text(boardName)
            } footer: {
                Text("Download your Boardsesh account data for the selected board. Changes saved only on this device won’t appear.")
            }
        }
        .disabled(loading)
        .navigationTitle("Export climbing data")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { fetch(request: false) }
    }

    private func fetch(request: Bool) {
        guard !loading else { return }
        loading = true
        failure = nil
        Task {
            defer { loading = false }
            guard owner == store.userId else { return }
            do {
                let operation = request ? "mutation" : "query"
                let field = request ? "requestUserDataExport" : "userDataExport"
                let result: Reply = try await store.api.query("""
                    \(operation) Export($boardType: String!) {
                        archive: \(field)(boardType: $boardType) { status period files { format filename } }
                    }
                    """, variables: ["boardType": boardName])
                guard owner == store.userId else { return }
                archive = result.archive
            } catch {
                failure = error.localizedDescription
            }
        }
    }

    private func download(_ format: String) {
        guard let archive, !loading else { return }
        loading = true
        failure = nil
        Task {
            defer { loading = false }
            guard owner == store.userId else { return }
            do {
                let result: LinkReply = try await store.api.query("""
                    query Download($boardType: String!, $period: String!, $format: UserDataExportFormat!) {
                        userDataExportDownload(boardType: $boardType, period: $period, format: $format) { url }
                    }
                    """, variables: ["boardType": boardName, "period": archive.period, "format": format])
                let url = result.userDataExportDownload.url
                guard owner == store.userId else { return }
                guard url.scheme == "https" else { throw URLError(.badURL) }
                openURL(url)
            } catch {
                failure = error.localizedDescription
            }
        }
    }
}
