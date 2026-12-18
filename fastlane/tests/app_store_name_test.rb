# frozen_string_literal: true

require "minitest/autorun"
require "tmpdir"
require "fileutils"
require_relative "../lib/app_store_name"

class AppStoreNameTest < Minitest::Test
  Localization = Struct.new(:locale, :name)
  Response = Struct.new(:to_models)
  AppInfo = Struct.new(:state, :names) do
    def get_app_info_localizations(limit:)
      raise "Expected all localizations" unless limit == 200
      names.map { |locale, name| Localization.new(locale, name) }
    end
  end
  Client = Struct.new(:records) do
    def get_app_infos(app_id:, limit:)
      raise "Unexpected App Info lookup" unless app_id == "test-app" && limit == 200
      Response.new(records)
    end
  end

  def setup
    @metadata = Dir.mktmpdir("boardsesh-names-")
    @locales = { "en-US" => "Boardsesh", "zh-Hans" => "Boardsesh" }
    @locales.each_key do |locale|
      FileUtils.mkdir_p(File.join(@metadata, locale))
      File.write(File.join(@metadata, locale, "description.txt"), "Climb.")
    end
    @live = AppInfo.new("READY_FOR_DISTRIBUTION", @locales)
    @draft = AppInfo.new("PREPARE_FOR_SUBMISSION", @locales)
  end

  def teardown
    FileUtils.remove_entry(@metadata)
  end

  def verify(*records)
    BoardseshStoreName.verify_apple!(client: Client.new(records), app_id: "test-app", metadata_path: @metadata)
  end

  def test_read_only_verification_follows_the_active_info_then_falls_back_to_live
    FileUtils.mkdir_p(File.join(@metadata, "default"))
    File.write(File.join(@metadata, "default", "description.txt"), "Fallback copy")
    replaced = AppInfo.new("REPLACED_WITH_NEW_INFO", { "en-US" => "Previous" })
    assert_includes verify(replaced, @live), "READY_FOR_DISTRIBUTION"
    %w[PREPARE_FOR_SUBMISSION READY_FOR_REVIEW WAITING_FOR_REVIEW IN_REVIEW ACCEPTED PENDING_RELEASE].each do |state|
      @draft.state = state
      note = verify(@live, @draft, replaced)
      assert_includes note, state
      assert_includes note, "en-US, zh-Hans"
    end
  end

  def test_a_live_match_cannot_hide_a_bad_draft_or_an_extra_localization
    ["Boardsesh: Board Climbing", "BoardSesh", "Boardsesh ", "训练板抱石", "", nil].each do |name|
      @draft.names = @locales.merge("de-DE" => name)
      error = assert_raises(BoardseshStoreName::Error) { verify(@draft, @live) }
      assert_includes error.message, "de-DE"
      assert_includes error.message, "exactly Boardsesh"
    end
  end

  def test_ambiguous_empty_and_missing_results_fail_closed
    [[], [@draft, @draft], [AppInfo.new(nil, @locales)], [AppInfo.new("IN_REVIEW", {})]].each do |records|
      assert_raises(BoardseshStoreName::Error) { verify(*records) }
    end
    @draft.names = { "en-US" => "Boardsesh" }
    assert_includes assert_raises(BoardseshStoreName::Error) { verify(@draft) }.message, "zh-Hans"
    @draft.names = [["en-US", "Boardsesh"], ["en-US", "Boardsesh"], ["zh-Hans", "Boardsesh"]]
    assert_raises(BoardseshStoreName::Error) { verify(@draft) }
  end

  def test_store_sources_never_localize_the_app_name
    metadata = File.expand_path("../metadata", __dir__)
    assert_empty Dir.glob(File.join(metadata, "*", "name.txt"))
    languages = Dir.glob(File.join(metadata, "android", "*")).select { |entry| File.directory?(entry) }
    refute_empty languages
    languages.each { |language| assert_equal "Boardsesh", File.read(File.join(language, "title.txt")).chomp }
  end
end
