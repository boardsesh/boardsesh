# frozen_string_literal: true

module CppCaptureProvenanceTests
  def story_runner
    instance = runner
    file = File.join(@root, "app-stores/apple/cpp/kilter/screenshots/en-US/iphone-16-pro-max/presentation.json")
    presentation = JSON.parse(File.read(file))
    source = presentation.fetch("cpp")
    source.delete("fixtureSha256")
    source["storyCapture"] = { "kind" => "view-stories" }
    yield presentation if block_given?
    File.write(file, JSON.generate(presentation))
    instance
  end

  # Stub the external CLI, leaving the normal lane, command arguments, working
  # directory, transport checks and status handling intact.
  def with_story_validator(exit_status: 0, count: 180)
    previous_path = ENV.fetch("PATH")
    executable = File.join(@root, "vp")
    File.write(executable, <<~SH)
      #!/bin/sh
      set -eu
      test "$*" = 'exec node --import tsx scripts/assert-cpp-screenshots.ts --target kilter'
      test -f app-stores/apple/cpp/kilter/screenshots/en-US/iphone-16-pro-max/presentation.json
      test -z "${CPP_TEST_PRIVATE_INPUT:-}"
      echo checked >> checked.txt
      echo 'Verified #{count} CPP screenshots and their native sources'
      exit #{exit_status}
    SH
    File.chmod(0o700, executable)
    ENV["PATH"] = "#{@root}#{File::PATH_SEPARATOR}#{previous_path}"
    ENV["CPP_TEST_PRIVATE_INPUT"] = "private"
    yield
  ensure
    ENV["PATH"] = previous_path
    ENV.delete("CPP_TEST_PRIVATE_INPUT")
  end

  def test_stages_only_after_full_story_check_and_checks_again_on_retry
    seed_staging_draft
    instance = story_runner
    with_story_validator do
      assert_equal "stage-assets", instance.run(action: "stage-assets").first.fetch("action")
      assert_equal 9, @client.uploads.length
      assert_equal "unchanged", instance.run(action: "stage-assets").first.fetch("action")
      assert_equal 2, File.readlines(File.join(@root, "checked.txt")).length
    end
  end

  def test_rejects_failed_or_partial_story_checks_before_any_apple_write
    instance = story_runner
    [{ exit_status: 1 }, { count: 9 }].each do |options|
      with_story_validator(**options) do
        error = assert_raises(BoardseshCPP::Error) { instance.run(action: "upload") }
        assert_includes error.message, "story verification failed"
        assert_empty @client.writes
      end
    end
  end

  def test_rejects_dual_or_mixed_provenance_and_story_claims_for_retained_replays
    fixture = { "fixtureSha256" => "a" * 64 }
    story = { "storyCapture" => { "kind" => "view-stories" } }
    instance = story_runner { |presentation| presentation.fetch("cpp").merge!(fixture) }
    assert_raises(BoardseshCPP::Error) { instance.run(action: "upload") }
    assert_empty @client.writes
    verifier = BoardseshCPP::CaptureProvenance.new(@root, "kilter", "a" * 64, retained: false)
    assert verifier.valid?(fixture)
    refute verifier.valid?(story)
    retained = BoardseshCPP::CaptureProvenance.new(@root, "kilter", "a" * 64, retained: true)
    refute retained.valid?(story)
    with_story_validator do
      current = BoardseshCPP::CaptureProvenance.new(@root, "kilter", "a" * 64, retained: false)
      assert current.valid?(story)
      assert current.valid?(story)
      refute current.valid?(fixture)
      assert_equal 1, File.readlines(File.join(@root, "checked.txt")).length
    end
  end

  def test_full_story_check_keeps_the_fastlane_framed_hash_gate
    instance = story_runner do |presentation|
      presentation.fetch("files").fetch("00-image.png")["framedSha256"] = "f" * 64
    end
    with_story_validator do
      error = assert_raises(BoardseshCPP::Error) { instance.run(action: "upload") }
      assert_includes error.message, "stale provenance"
      assert_empty @client.writes
    end
  end
end
