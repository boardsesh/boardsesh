# frozen_string_literal: true

require_relative "cpp_asset_snapshot"

module BoardseshCPP
  # Explicit refresh only. The ordinary stage-assets path never creates a version
  # and cannot resume the destructive portion of this operation.
  module ApprovedRefresh
    include AssetSnapshot

    class VersionMap < Hash
      def []=(key, id)
        raise Error, "Duplicate CPP target" if key?(key)
        super
      end
    end

    private

    def refresh_approved(selected, targets, action, raw)
      unless action == "stage-assets" && !@retained_source && @keyword_ids == {}
        raise Error, "Refreshing an approved CPP requires fresh stage-assets without keyword overrides"
      end
      versions = JSON.parse(raw, object_class: VersionMap)
      unless versions.is_a?(Hash) && versions.keys.sort == selected.sort &&
             versions.values.uniq.size == selected.size &&
             versions.values.all? { |id| id.is_a?(String) && id.match?(/\A[A-Za-z0-9-]{1,128}\z/) }
        raise Error, "Supply one distinct approved version ID per selected CPP"
      end
      pages = @client.list("/v1/apps/#{@app_id}/appCustomProductPages?limit=200")
      entries = selected.map do |target|
        config = targets.fetch(target)
        name = config.fetch("referenceName")
        matches = pages.select { |page| page.dig("attributes", "name") == name }
        raise Error, "Expected one existing CPP named #{name}" unless matches.one?
        page = verified_draft_page(matches.first.fetch("id"), name)
        entry = { "target" => target, "config" => config, "page" => page, "assets" => local_assets(target, config),
                  "originalVisible" => page.dig("attributes", "visible"), "approvedId" => versions.fetch(target) }
        approved = refresh_versions(entry).first
        entry["deepLink"] = approved.dig("attributes", "deepLink")
        entry["source"] = snapshot(approved)
        unless entry["source"].keys.sort == entry["assets"].map { |asset| asset.fetch("locale") }.sort
          raise Error, "CPP #{target} approved locales differ from the capture"
        end
        entry["assets"].each do |asset|
          original = entry["source"].fetch(asset.fetch("locale"))
          asset["promotionalText"] = original.fetch("localization").dig("attributes", "promotionalText")
        end
        entry
      end
      # No Apple writes until every selected page and capture has passed.
      entries.map { |entry| refresh_page(entry) }
    rescue JSON::ParserError
      raise Error, "Invalid CPP version mapping or JSON response"
    end

    def refresh_versions(entry)
      page = entry.fetch("page")
      current = verified_draft_page(page.fetch("id"), entry.fetch("config").fetch("referenceName"))
      unless current.fetch("attributes").values_at("url", "visible") == page.fetch("attributes").values_at("url", "visible")
        raise Error, "CPP link or visibility changed"
      end
      versions = verified_page_versions(current).reject { |version| version.dig("attributes", "state") == "REPLACED_WITH_NEW_VERSION" }
      approved = versions.find { |version| version["id"] == entry.fetch("approvedId") }
      draft = versions.find { |version| version["id"] == entry["draftId"] } if entry["draftId"]
      unless approved && approved.dig("attributes", "state") == "APPROVED" &&
             versions.length == (entry["draftId"] ? 2 : 1) &&
             (!entry.key?("deepLink") || approved.dig("attributes", "deepLink") == entry["deepLink"]) &&
             (!entry["draftId"] || (draft && draft.dig("attributes", "state") == "PREPARE_FOR_SUBMISSION" &&
                                     draft.dig("attributes", "deepLink") == entry["deepLink"]))
        raise Error, "CPP #{entry.fetch('target')} expected only the pinned approval and any draft created in this run"
      end
      [approved, draft]
    end

    def refresh_page(entry)
      approved = refresh_versions(entry).first
      attributes = approved.fetch("attributes").slice("deepLink").compact
      created = create("appCustomProductPageVersions", attributes, { "appCustomProductPage" => relationship("appCustomProductPages", entry.fetch("page")) })
      unless created["type"] == "appCustomProductPageVersions" && created["id"].is_a?(String) &&
             !created["id"].empty? && created["id"] != approved.fetch("id")
        raise Error, "Apple did not return a distinct CPP version"
      end
      entry["draftId"] = created.fetch("id")
      @log.call("CPP #{entry.fetch('target')} created draft #{entry.fetch('draftId')}")
      source = entry.fetch("source")
      draft, inherited = wait_for_draft(entry)
      entry["version"] = draft
      ensure_localizations(draft, source, inherited)
      localized = snapshot(draft)
      validate_copies(entry, localized)
      refresh_versions(entry)
      copy_memberships(source, localized)
      current = snapshot(draft)
      validate_copies(entry, current)
      unless keyword_ids_by_locale(source) == keyword_ids_by_locale(current)
        raise Error, "CPP draft keyword assignments differ from the approval"
      end
      entry["keywordMemberships"] = keyword_memberships(current)
      clear_copies(entry, current)
      stage_existing_assets(entry)
      refresh_versions(entry)
      summary(entry, "stage-assets").merge(
        "publication" => "Verified new draft #{entry.fetch('draftId')}. Approved links, promotional text and keyword assignments retained. No review submitted."
      )
    rescue Error
      @log.call("Inspect draft #{entry['draftId']} before recovery. Inherited draft screenshots may have been removed.") if entry["draftId"]
      raise
    end

    # Creation is never retried. Give the version and copied content time to
    # appear before classifying an empty response as a genuinely blank draft.
    def wait_for_draft(entry)
      previous = nil
      6.times do |attempt|
        @sleeper.call(5) if attempt.positive?
        begin
          draft = refresh_versions(entry).last
          inherited = snapshot(draft)
          validate_copies(entry, inherited)
          signature = draft_signature(inherited)
          return [draft, inherited] if previous == signature && (attempt >= 3 || inherited.keys.sort == entry.fetch("source").keys.sort)
          previous = signature
        rescue Error
          previous = nil
          raise if attempt == 5
        end
      end
      raise Error, "New CPP draft has not stabilized. Inspect the draft before proceeding"
    end

    def draft_signature(remote)
      remote.transform_values do |item|
        sets = item.fetch("sets").transform_values do |set|
          images = set.fetch("screenshots")
          [set.dig("set", "id"), images.map { |row| row.fetch("id") }, fingerprints(images)]
        end
        [item.dig("localization", "id"), item.dig("localization", "attributes", "promotionalText"), item.fetch("keywords").sort, sets]
      end
    end

    def keyword_ids_by_locale(remote)
      remote.transform_values { |item| item.fetch("keywords").sort }
    end

    def ensure_localizations(draft, source, inherited)
      source.each do |locale, original|
        next if inherited.key?(locale)
        attributes = original.fetch("localization").fetch("attributes").slice("locale", "promotionalText").compact
        create(
          "appCustomProductPageLocalizations", attributes, { "appCustomProductPageVersion" => relationship("appCustomProductPageVersions", draft) }
        )
      end
    end

    def copy_memberships(source, localized)
      raise Error, "Missing draft locales" unless source.keys.sort == localized.keys.sort
      source.each do |locale, original|
        existing = localized.fetch(locale)
        localization = existing.fetch("localization")
        missing = original.fetch("keywords") - existing.fetch("keywords")
        next if missing.empty?
        @client.request("POST", "/v1/appCustomProductPageLocalizations/#{localization.fetch('id')}/relationships/searchKeywords",
                        { "data" => missing.map { |id| { "type" => "appKeywords", "id" => id } } })
      end
    end

    def resource_ids(remote)
      remote.values.flat_map do |item|
        [item.fetch("localization")] + item.fetch("sets").values.flat_map do |set|
          [set.fetch("set"), *set.fetch("screenshots")]
        end
      end.map do |resource|
        id = resource.fetch("id")
        raise Error, "Missing CPP resource ID" unless id.is_a?(String) && !id.empty?
        [resource.fetch("type"), id]
      end
    end

    def validate_copies(entry, draft)
      source = entry.fetch("source")
      ids = resource_ids(draft)
      unless ids.uniq == ids && (ids & resource_ids(source)).empty?
        raise Error, "CPP draft has shared resources"
      end
      draft.each do |locale, item|
        original = source[locale]
        unless original && (item.fetch("keywords") - original.fetch("keywords")).empty? &&
               item.dig("localization", "attributes", "promotionalText") == original.dig("localization", "attributes", "promotionalText")
          raise Error, "Unexpected CPP draft locale, promotional text or keyword"
        end
        devices = entry.fetch("assets").find { |asset| asset.fetch("locale") == locale }.fetch("devices")
        item.fetch("sets").each do |display, set|
          images = set.fetch("screenshots")
          originals = original.dig("sets", display, "screenshots")
          unless devices.key?(display) && (images.empty? || (originals && fingerprints(images) == fingerprints(originals)))
            raise Error, "Unrecognized inherited CPP screenshots. Inspect the new draft in App Store Connect"
          end
        end
      end
    end

    def fingerprints(images)
      images.map do |image|
        name, bytes, md5 = image.fetch("attributes").values_at("fileName", "fileSize", "sourceFileChecksum")
        unless image["type"] == "appScreenshots" && image.dig("attributes", "assetDeliveryState", "state") == "COMPLETE" &&
               name.is_a?(String) && !name.empty? && bytes.is_a?(Integer) && bytes.positive? && md5.to_s.match?(/\A[0-9a-f]{32}\z/i)
          raise Error, "Unverified inherited screenshot"
        end
        [name, bytes, md5]
      end
    end

    def clear_copies(entry, current)
      current.each do |locale, item|
        item.fetch("sets").each do |display, set|
          images = set.fetch("screenshots")
          next if images.empty?
          _, draft = refresh_versions(entry)
          localization = localizations(draft).find { |row| row.dig("attributes", "locale") == locale }
          raise Error, "Draft localization changed" unless localization && localization["id"] == item.fetch("localization")["id"]
          sets = @client.list("/v1/appCustomProductPageLocalizations/#{localization.fetch('id')}/appScreenshotSets?limit=200")
          owned = sets.find { |row| row.dig("attributes", "screenshotDisplayType") == display }
          raise Error, "Draft set changed" unless owned && owned["id"] == set.fetch("set")["id"]
          fresh = ordered_screenshots(owned)
          unless fresh.map { |row| row.fetch("id") } == images.map { |row| row.fetch("id") } && fingerprints(fresh) == fingerprints(images)
            raise Error, "Draft screenshots changed after preflight"
          end
          fresh.each { |image| @client.request("DELETE", "/v1/appScreenshots/#{image.fetch('id')}") }
        end
      end
    end

    def validate_cleared_draft(entry, remote)
      refresh_versions(entry)
      validate_copies(entry, remote)
      unless remote.values.all? { |item| item.fetch("sets").values.all? { |set| set.fetch("screenshots").empty? } }
        raise Error, "CPP draft is not empty after clearing inherited screenshots. Inspect the draft before staging"
      end
    end
  end
end
