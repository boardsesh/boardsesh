require "minitest/autorun"
require "tmpdir"
require_relative "../lib/approved_listing"

class ApprovedListingTest < Minitest::Test
  def test_current_listing_is_approved
    ApprovedListing.verify!(File.expand_path("../metadata", __dir__))
  end

  def test_only_release_fields_can_be_changed
    Dir.mktmpdir do |dir|
      assert_raises(Errno::ENOENT) { ApprovedListing.verify!(dir) }
      ApprovedListing.verify!(dir, legacy: true)
      File.write(File.join(dir, "description.txt"), "Approved")
      File.write(File.join(dir, "marketing-approved.json"), JSON.generate("description.txt" => Digest::SHA256.hexdigest("Approved")))
      File.write(File.join(dir, "release_notes.txt"), "Changes")
      ApprovedListing.verify!(dir)
      File.write(File.join(dir, "description.txt"), "Replacement")
      assert_raises(RuntimeError) { ApprovedListing.verify!(dir, legacy: true) }
    end
  end
end
