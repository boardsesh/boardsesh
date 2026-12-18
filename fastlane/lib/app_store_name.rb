# frozen_string_literal: true

module BoardseshStoreName
  NAME = "Boardsesh"
  class Error < StandardError; end

  # Deliver loads old release files and expands "default" after evaluating its
  # configuration. Clear the effective option at the upload boundary, before
  # it compares localized App Info or constructs any update payload.
  module AppleMetadata
    def upload
      options[:name] = {} unless options[:skip_metadata]
      super
    end
  end

  def self.lock_deliver!
    require "deliver/upload_metadata"
    Deliver::UploadMetadata.prepend(AppleMetadata)
  end

  # An editable or submitted App Info supersedes the live record for this
  # check. Spaceship's fetch_edit_app_info omits READY_FOR_REVIEW and ACCEPTED.
  def self.verify_apple!(client:, app_id:, metadata_path:)
    raise Error, "Cannot verify App Store names without the app" if app_id.to_s.empty?
    records = client.get_app_infos(app_id: app_id, limit: 200).to_models
    current = records.reject { |info| info.state == "REPLACED_WITH_NEW_INFO" }
    live, pending = current.partition { |info| info.state == "READY_FOR_DISTRIBUTION" }
    candidates = pending.empty? ? live : pending
    unless candidates.one? && !candidates.first.state.to_s.empty?
      raise Error, "Expected one current App Info to verify localized names in App Store Connect"
    end
    info = candidates.first
    localizations = info.get_app_info_localizations(limit: 200)
    locales = localizations.map(&:locale)
    if locales.empty? || locales.any? { |locale| locale.to_s.empty? } || locales.uniq.length != locales.length
      raise Error, "App Store Connect returned missing or duplicate App Info locales"
    end
    # A historical "default" directory supplies fallbacks, never an Apple locale.
    expected = Dir.glob(File.join(metadata_path, "*", "*.txt"))
      .map { |path| File.basename(File.dirname(path)) }
      .grep(/\A[a-z]{2,3}(?:-[A-Za-z0-9]+)*\z/).uniq
    missing = expected - locales
    wrong = localizations.reject { |localization| localization.name == NAME }.map(&:locale)
    unless missing.empty? && wrong.empty?
      raise Error, "Set the App Store name to exactly #{NAME} in App Store Connect for #{(missing + wrong).sort.join(', ')} (#{info.state}). Fastlane cannot change app names."
    end
    "Verified App Store name #{NAME} for #{info.state} in #{locales.sort.join(', ')}."
  end
end
