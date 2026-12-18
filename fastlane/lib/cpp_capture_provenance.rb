# frozen_string_literal: true

require "open3"

module BoardseshCPP
  # One verifier per target and preflight. A target must be entirely recorded
  # or entirely story-based. A retained replay remains bound to its fixture.
  class CaptureProvenance
    def initialize(root, target, fixture_hash, retained:)
      @root, @target, @fixture_hash = root, target, fixture_hash
      @source = :recording if retained
    end

    def valid?(provenance)
      if provenance.key?("storyCapture")
        return false if @source == :recording || provenance.key?("fixtureSha256")
        return false unless provenance["storyCapture"].is_a?(Hash) && provenance["storyCapture"]["kind"] == "view-stories"
        verify_stories! unless @source == :stories
        @source = :stories
      else
        return false if @source == :stories || provenance["fixtureSha256"] != @fixture_hash
        @source = :recording
      end
      true
    end

    private

    # Use the same whole-target check as CI, including the checkout hash, exact
    # scene inventory, raw pixels, sidecars and framed files. Never pass Apple
    # credentials to the child or echo arbitrary child output into store logs.
    def verify_stories!
      environment = ENV.to_h.slice("PATH", "HOME", "TMPDIR")
      output, _, status = Open3.capture3(
        environment, "vp", "exec", "node", "--import", "tsx", "scripts/assert-cpp-screenshots.ts",
        "--target", @target, chdir: @root, unsetenv_others: true
      )
      unless status.success? && output.lines.map(&:strip).include?("Verified 180 CPP screenshots and their native sources")
        raise Error, "CPP #{@target} story verification failed. Run vp exec tsx scripts/assert-cpp-screenshots.ts --target #{@target}"
      end
    rescue SystemCallError
      raise Error, "Could not start CPP story verification for #{@target}. Check vp and the repository checkout."
    end
  end
end
