import AuthenticationServices
import SwiftUI

struct SignInView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.webAuthenticationSession) private var browser
    @Environment(\.dismiss) private var dismiss
    @State private var registering = false
    @State private var email = ""
    @State private var password = ""
    @State private var name = ""
    @State private var working = false
    @State private var failure: String?
    @FocusState private var focused: Field?

    private enum Field { case name, email, password }

    private var trimmedEmail: String { email.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var trimmedName: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var canSubmit: Bool {
        validEmail(trimmedEmail) && !password.isEmpty &&
            (!registering || ((8...128).contains(password.utf16.count) && trimmedName.utf16.count <= 100))
    }

    var body: some View {
        Form {
            Section {
                Button { submit(.apple) } label: {
                    Label("Continue with Apple", systemImage: "apple.logo")
                }
                Button("Continue with Google") { submit(.google) }
            }
            Section {
                Picker("Email sign-in", selection: $registering) {
                    Text("Sign in").tag(false)
                    Text("Create account").tag(true)
                }
                .pickerStyle(.segmented)
                .onChange(of: registering) {
                    password = ""
                    failure = nil
                }
                if registering {
                    TextField("Name (optional)", text: $name)
                        .textContentType(.name)
                        .focused($focused, equals: .name)
                        .submitLabel(.next)
                        .onSubmit { focused = .email }
                }
                TextField("Email address", text: $email)
                    .keyboardType(.emailAddress)
                    .textContentType(.username)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .focused($focused, equals: .email)
                    .submitLabel(.next)
                    .onSubmit { focused = .password }
                SecureField("Password", text: $password)
                    .textContentType(registering ? .newPassword : .password)
                    .focused($focused, equals: .password)
                    .submitLabel(.go)
                    .onSubmit { if canSubmit { submit() } }
            } header: {
                Text("Or use email")
            } footer: {
                if registering {
                    Text("Use 8–128 characters for your password and up to 100 for your name.")
                }
            }
            Section {
                if let failure { Text(failure).foregroundStyle(.red) }
                Button { submit() } label: {
                    Group {
                        if working { ProgressView() }
                        else if registering { Text("Create account") }
                        else { Text("Sign in") }
                    }
                    .frame(maxWidth: .infinity)
                }
                .buttonStyle(.glassProminent)
                .controlSize(.large)
                .disabled(!canSubmit)
                if !registering {
                    NavigationLink("Forgot password?") { ForgotPasswordView(email: trimmedEmail) }
                }
            }
        }
        .navigationTitle("Boardsesh")
        .navigationBarTitleDisplayMode(.inline)
        .disabled(working)
        .navigationBarBackButtonHidden(working)
        .interactiveDismissDisabled(working)
        .scrollDismissesKeyboard(.interactively)
    }

    private func submit(_ provider: AccountProvider? = nil) {
        guard !working else { return }
        working = true
        focused = nil
        failure = nil
        Task {
            defer { working = false }
            do {
                if let provider {
                    let transfer = try await provider.authenticate(using: browser)
                    try await store.account.signIn(.exchange, fields: ["transferToken": transfer])
                } else {
                    var fields = ["email": trimmedEmail, "password": password]
                    if registering, !trimmedName.isEmpty { fields["name"] = trimmedName }
                    try await store.account.signIn(registering ? .register : .credentials, fields: fields)
                }
                password = ""
                dismiss()
            } catch let error as ASWebAuthenticationSessionError where error.code == .canceledLogin {
                return
            } catch is CancellationError {
                return
            } catch {
                failure = error.localizedDescription
            }
        }
    }
}

private func validEmail(_ email: String) -> Bool {
    email.wholeMatch(of: #/[^\s@]+@[^\s@]+\.[^\s@]+/#) != nil
}

private struct ForgotPasswordView: View {
    @State var email: String
    @State private var sending = false
    @State private var sent = false
    @State private var failure: String?

    private var trimmedEmail: String { email.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        Form {
            if sent {
                ContentUnavailableView(
                    "Check your inbox", systemImage: "envelope",
                    description: Text("If that email belongs to an account, you’ll receive a password reset link.")
                )
                Button("Use a different email") { sent = false }
            } else {
                TextField("Email address", text: $email)
                    .keyboardType(.emailAddress)
                    .textContentType(.emailAddress)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                if let failure { Text(failure).foregroundStyle(.red) }
                Button("Send reset link") {
                    failure = nil
                    sending = true
                    Task {
                        defer { sending = false }
                        do {
                            try await NativeAuth.post(.forgotPassword, ["email": trimmedEmail])
                            sent = true
                        } catch {
                            failure = error.localizedDescription
                        }
                    }
                }
                .disabled(!validEmail(trimmedEmail))
                if sending { ProgressView() }
            }
        }
        .disabled(sending)
        .navigationTitle("Reset password")
    }
}
