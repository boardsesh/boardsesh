# frozen_string_literal: true

module CppApprovedRefreshTests
  def seed_approved_cpp(draft: :blank)
    seed_staging_draft(state: "APPROVED")
    @client.seed("appCustomProductPageLocalizations", "approved-en", {
      "locale" => "en-US", "promotionalText" => "Previously approved text"
    }, "appCustomProductPageVersion" => @client.link("appCustomProductPageVersions", "kilter-version"))
    @client.resources["appCustomProductPageLocalizations"]["approved-en"]["keywords"] = %w[opaque-kilter opaque-tension]
    @client.seed("appScreenshotSets", "approved-set", { "screenshotDisplayType" => "APP_IPHONE_67" },
                 "appCustomProductPageLocalization" => @client.link("appCustomProductPageLocalizations", "approved-en"))
    @client.resources["appScreenshotSets"]["approved-set"]["orderedIds"] = 9.times.map do |index|
      id = "approved-image-#{index}"
      @client.seed("appScreenshots", id, {
        "fileName" => format("%02d-image.png", index), "fileSize" => 100_000 + index,
        "sourceFileChecksum" => Digest::MD5.hexdigest(id), "assetDeliveryState" => { "state" => "COMPLETE" }
      }, "appScreenshotSet" => @client.link("appScreenshotSets", "approved-set"))
      id
    end
    @approved_resources = approved_resource_snapshot
    simulate_cpp_draft(draft)
  end

  def approved_resource_snapshot
    resources = @client.resources
    JSON.generate([
      resources["appCustomProductPages"]["kilter-page"],
      resources["appCustomProductPageVersions"]["kilter-version"],
      resources["appCustomProductPageLocalizations"]["approved-en"],
      resources["appScreenshotSets"]["approved-set"],
      9.times.map { |index| resources["appScreenshots"]["approved-image-#{index}"] }
    ])
  end

  # Only this fake permits individual screenshot removal. Give it separate
  # resources for each copy so writes to the approved page stay observable.
  def simulate_cpp_draft(draft)
    original = @client.method(:request)
    @client.define_singleton_method(:request) do |method, path, body = nil|
      if method == "DELETE" && path.start_with?("/v1/appScreenshots/")
        @writes << [method, path, body]
        id = path.split("/").last
        image = @resources["appScreenshots"].fetch(id)
        set_id = image.dig("relationships", "appScreenshotSet", "data", "id")
        @resources["appScreenshotSets"].fetch(set_id).fetch("orderedIds").delete(id)
        @resources["appScreenshots"].delete(id)
        next {}
      end

      result = original.call(method, path, body)
      next result unless method == "POST" && path == "/v1/appCustomProductPageVersions" && draft != :blank

      approved = @resources["appCustomProductPageLocalizations"].fetch("approved-en")
      seed("appCustomProductPageLocalizations", "draft-en", approved.fetch("attributes").dup,
           "appCustomProductPageVersion" => link("appCustomProductPageVersions", result.dig("data", "id")))
      @resources["appCustomProductPageLocalizations"]["draft-en"]["keywords"] = approved.fetch("keywords").dup
      previous = @resources["appScreenshotSets"].fetch("approved-set")
      seed("appScreenshotSets", "draft-set", previous.fetch("attributes").dup,
           "appCustomProductPageLocalization" => link("appCustomProductPageLocalizations", "draft-en"))
      @resources["appScreenshotSets"]["draft-set"]["orderedIds"] = previous.fetch("orderedIds").map.with_index do |id, index|
        # Put the problem last to catch accidental partial deletion.
        next id if draft == :shared_id && index == 8
        copy = @resources["appScreenshots"].fetch(id).fetch("attributes").dup
        copy["sourceFileChecksum"] = "f" * 32 if draft == :changed && index == 8
        seed("appScreenshots", "draft-image-#{index}", copy, "appScreenshotSet" => link("appScreenshotSets", "draft-set"))
        "draft-image-#{index}"
      end
      result
    end
  end

  def refresh_approved_cpp(mapping = { "kilter" => "kilter-version" })
    runner(keyword_ids: {}).run(action: "stage-assets", approved_versions_json: JSON.generate(mapping))
  end

  def assert_approved_cpp_intact
    assert_equal @approved_resources, approved_resource_snapshot
    refute @client.writes.any? { |_, path, _| path.match?(%r{\A/v1/(appCustomProductPages|reviewSubmission|appStoreVersion)}) }
  end

  def assert_refreshed_draft
    assert_approved_cpp_intact
    creation = @client.writes.select { |method, path, _| method == "POST" && path == "/v1/appCustomProductPageVersions" }
    assert_equal 1, creation.length
    payload = creation.first.last.fetch("data")
    assert_equal "appCustomProductPageVersions", payload.fetch("type")
    assert_equal @client.link("appCustomProductPages", "kilter-page"), payload.dig("relationships", "appCustomProductPage")
    draft = @client.resources["appCustomProductPageVersions"].values.find { |version| version["id"] != "kilter-version" }
    assert_equal "PREPARE_FOR_SUBMISSION", draft.dig("attributes", "state")
    locales = @client.list("/v1/appCustomProductPageVersions/#{draft.fetch('id')}/appCustomProductPageLocalizations")
    assert_equal 1, locales.length
    assert_equal "en-US", locales.first.dig("attributes", "locale")
    assert_equal %w[opaque-kilter opaque-tension], locales.first.fetch("keywords").sort
    assert_equal 9, @client.uploads.length
    sets = @client.list("/v1/appCustomProductPageLocalizations/#{locales.first.fetch('id')}/appScreenshotSets")
    assert_equal 1, sets.length
    images = @client.list("/v1/appScreenshotSets/#{sets.first.fetch('id')}/appScreenshots")
    assert_equal 9, images.length
    assert images.all? { |image| image.dig("attributes", "assetDeliveryState", "state") == "COMPLETE" }
  end

  def test_approved_refresh_copies_only_existing_keyword_ids_to_blank_draft
    seed_approved_cpp
    refresh_approved_cpp
    assert_refreshed_draft
    refute @client.writes.any? { |method, _, _| method == "DELETE" }
    requests = @client.writes.select { |_, path, _| path.end_with?("/relationships/searchKeywords") }
    assert_equal 1, requests.length
    assert_equal "POST", requests.first.first
    assert_equal %w[opaque-kilter opaque-tension], requests.first.last.fetch("data").map { |item| item.fetch("id") }.sort
  end

  def test_approved_refresh_replaces_only_proven_draft_copies
    seed_approved_cpp(draft: :copied)
    refresh_approved_cpp
    assert_refreshed_draft
    deletions = @client.writes.select { |method, _, _| method == "DELETE" }
    assert_equal 9.times.map { |index| "/v1/appScreenshots/draft-image-#{index}" }, deletions.map { |_, path, _| path }.sort
    refute @client.writes.any? { |_, path, _| path.include?("searchKeywords") }
  end

  def test_copy_and_upload_order_come_from_ordered_relationships
    seed_approved_cpp(draft: :copied)
    original = @client.method(:list)
    @client.define_singleton_method(:list) do |path|
      rows = original.call(path)
      path.include?("/draft-set/appScreenshots?") ? rows.reverse : rows
    end
    refresh_approved_cpp
    assert_refreshed_draft
  end

  def test_approved_refresh_stops_if_relationships_change
    seed_approved_cpp(draft: :copied)
    original = @client.method(:list)
    @client.define_singleton_method(:list) do |path|
      rows = original.call(path)
      path.include?("/draft-set/relationships/appScreenshots?") ? rows.drop(1) : rows
    end
    assert_raises(BoardseshCPP::Error) { refresh_approved_cpp }
    assert_equal [["POST", "/v1/appCustomProductPageVersions"]], @client.writes.map { |verb, path, _| [verb, path] }
    assert_approved_cpp_intact
  end

  def test_refresh_retains_existing_deep_link_and_copy
    seed_approved_cpp
    link = "https://www.boardsesh.com/boards/kilter"
    @client.resources["appCustomProductPageVersions"]["kilter-version"]["attributes"]["deepLink"] = link
    @approved_resources = approved_resource_snapshot
    refresh_approved_cpp
    assert_refreshed_draft
    assert_equal link, @client.writes.first.last.dig("data", "attributes", "deepLink")
    assert_equal "Previously approved text", @client.writes[1].last.dig("data", "attributes", "promotionalText")
  end

  def test_approved_refresh_stops_before_deleting_any_changed_copy
    seed_approved_cpp(draft: :changed)
    assert_raises(BoardseshCPP::Error) { refresh_approved_cpp }
    assert_equal [["POST", "/v1/appCustomProductPageVersions"]], @client.writes.map { |verb, path, _| [verb, path] }
    assert_approved_cpp_intact
  end

  def test_approved_refresh_stops_before_deleting_any_shared_image
    seed_approved_cpp(draft: :shared_id)
    assert_raises(BoardseshCPP::Error) { refresh_approved_cpp }
    assert_equal [["POST", "/v1/appCustomProductPageVersions"]], @client.writes.map { |verb, path, _| [verb, path] }
    assert_approved_cpp_intact
  end

  def test_approved_refresh_refuses_an_already_editable_version
    seed_staging_draft
    assert_raises(BoardseshCPP::Error) { refresh_approved_cpp }
    assert_empty @client.writes
  end

  def test_transient_creation_lag_does_not_post_twice
    seed_approved_cpp(draft: :copied)
    original = @client.method(:list)
    delayed = false
    @client.define_singleton_method(:list) do |path|
      rows = original.call(path)
      if !delayed && path.include?("/appCustomProductPageVersions?") && rows.length == 2
        delayed = true
        rows.take(1)
      else
        rows
      end
    end
    refresh_approved_cpp
    assert delayed
    assert_refreshed_draft
  end

  def test_refresh_is_only_for_explicit_staging_without_overrides
    seed_approved_cpp
    raw = JSON.generate({ "kilter" => "kilter-version" })
    %w[plan create upload submit].each do |action|
      assert_raises(BoardseshCPP::Error) { runner(keyword_ids: {}).run(action: action, approved_versions_json: raw) }
    end
    assert_raises(BoardseshCPP::Error) { runner.run(action: "stage-assets", approved_versions_json: raw) }
    assert_empty @client.writes
  end

  def test_approved_refresh_requires_exact_target_and_version_before_any_write
    seed_approved_cpp
    [
      { "kilter" => "other-version" },
      { "tension" => "kilter-version" },
      { "kilter" => "kilter-version", "tension" => "other-version" }
    ].each do |mapping|
      assert_raises(BoardseshCPP::Error) { refresh_approved_cpp(mapping) }
      assert_empty @client.writes
    end
  end
end
