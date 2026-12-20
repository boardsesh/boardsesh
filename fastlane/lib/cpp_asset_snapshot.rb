# frozen_string_literal: true

module BoardseshCPP
  module AssetSnapshot
    private

    def unique_index(resources)
      index = resources.to_h { |resource| yield resource }
      raise Error, "Ambiguous CPP localization or display type" if index.length != resources.length || index.key?(nil)
      index
    end

    def ordered_screenshots(set)
      base = "/v1/appScreenshotSets/#{set.fetch('id')}"
      images = @client.list("#{base}/appScreenshots?limit=200")
      indexed = unique_index(images) { |image| [image.fetch("id"), image] }
      order = @client.list("#{base}/relationships/appScreenshots?limit=200").map { |item| item.fetch("id") }
      unless order.uniq == order && order.sort == indexed.keys.sort
        raise Error, "CPP screenshot membership changed while reading display order"
      end
      order.map { |id| indexed.fetch(id) }
    end

    def snapshot(version)
      unique_index(localizations(version)) do |localization|
        base = "/v1/appCustomProductPageLocalizations/#{localization.fetch('id')}"
        sets = unique_index(@client.list("#{base}/appScreenshotSets?limit=200")) do |set|
          images = ordered_screenshots(set)
          [set.dig("attributes", "screenshotDisplayType"), { "set" => set, "screenshots" => images }]
        end
        keywords = @client.list("#{base}/searchKeywords?limit=200").map { |keyword| keyword.fetch("id") }
        [localization.dig("attributes", "locale"), { "localization" => localization, "sets" => sets, "keywords" => keywords }]
      end
    end
  end
end
