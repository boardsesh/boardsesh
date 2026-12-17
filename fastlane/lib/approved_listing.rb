require "json"
require "digest"

module ApprovedListing
  def self.verify!(root, legacy: false)
    receipt = File.join(root, "marketing-approved.json")
    # Older app releases predate the handoff and supply their own pinned metadata.
    return if legacy && !File.exist?(receipt)
    approved = JSON.parse(File.read(receipt))
    files = Dir.chdir(root) do
      Dir.glob("**/*").select { |path| File.file?(path) }.reject do |path|
        %w[marketing-approved.json release_notes.txt default.txt promotional_text.txt].include?(File.basename(path))
      end
    end
    raise "Store listing files differ from the approved export" unless files.sort == approved.keys.sort && !files.empty?
    files.each do |file|
      raise "Unapproved listing change in #{file}" unless Digest::SHA256.file(File.join(root, file)).hexdigest == approved.fetch(file)
    end
  end
end
