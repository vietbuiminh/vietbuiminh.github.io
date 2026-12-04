#!/usr/bin/env ruby
# frozen_string_literal: true

# Copies the photos of a public iCloud Shared Album into the site, for the /photos page
# (roadtrip/photos.md, through _includes/album.html). The deploy workflow runs it before
# Jekyll builds, with the album link from the ICLOUD_ALBUM secret. To run it locally:
#
#   ruby _scripts/fetch_album.rb "https://photos.icloud.com/shared/album/0e4N9..."
#
# It writes, both git-ignored:
#   assets/img/album/<id>.jpg, <id>-thumb.jpg   each photo, and a smaller copy for the grid
#   _data/album.json                            the list the page is built from, newest first
# Photos saved by an earlier run are kept, so each run only downloads new ones, and the
# photos taken out of the album are deleted.
#
# Every copy is made with ImageMagick (brew install imagemagick), which takes out the
# location and other camera data, turns the photo upright and keeps its colour profile.
# Videos are left out.
#
# Apple has no API for this, so the script makes the same requests as the album's public
# iCloud page, and Apple could change them. Albums shared with an "Anyone with the link"
# link (photos.icloud.com/shared/album/...) are read through Apple's CloudKit service.
# Older albums with a Public Website (www.icloud.com/sharedalbum/#...) are read the way
# Ben Borgers' e-ink picture frame does it (https://ben.page/eink). If a run fails, the
# photos from the last run stay. The exception is an album that is gone (deleted, or no
# longer shared by link): then its photos come off the site.

require "fileutils"
require "json"
require "net/http"
require "open3"
require "set"
require "time"
require "uri"

module Album
  URL_PATH = "/assets/img/album" # where the photos are served on the site
  # The size of each copy (its longest side, in pixels) and its JPEG quality, kept small
  # for a fast page: the grid's squares are at most about 170px wide, and the viewer
  # rarely shows a photo much bigger than the screen. Copies saved by earlier runs keep
  # their old size: after changing these, delete the "album-" caches (Actions > Caches).
  FULL = { size: 1600, quality: 80 }.freeze
  THUMB = { size: 512, quality: 75 }.freeze
  HEADERS = { "Content-Type" => "text/plain", "User-Agent" => "Mozilla/5.0" }.freeze

  # The album is gone: deleted, or no longer shared by link.
  class Gone < StandardError; end

  module_function

  def root = File.expand_path("..", __dir__)
  def photo_dir = File.join(root, "assets/img/album")
  def data_file = File.join(root, "_data/album.json")

  def post(url, body, origin)
    uri = URI(url)
    Net::HTTP.start(uri.host, uri.port, use_ssl: uri.scheme == "https", open_timeout: 15, read_timeout: 60) do |http|
      http.post(uri.request_uri, JSON.generate(body), HEADERS.merge("Origin" => origin))
    end
  end

  def get(url)
    uri = URI(url)
    response = Net::HTTP.start(uri.host, uri.port, use_ssl: uri.scheme == "https", open_timeout: 15, read_timeout: 120) do |http|
      http.get(uri.request_uri)
    end
    raise "download answered HTTP #{response.code}" unless response.is_a?(Net::HTTPSuccess)

    response.body
  end

  def clean_id(text) = text.to_s.gsub(/[^A-Za-z0-9-]/, "")

  # The album's name; its photos, each { "id", "caption", "date" }; and a function that
  # gives the download links of some of them, as { id => url }.
  def album(link)
    link.to_s.include?("/shared/album/") ? cloudkit_album(link) : shared_stream_album(link)
  end

  # ---- Albums shared by link: https://photos.icloud.com/shared/album/<key> ----

  def cloudkit_base = "https://ckdatabasews.icloud.com/database/1/com.apple.photos.cloud/production"

  def cloudkit(url, body, params)
    query = URI.encode_www_form({ remapEnums: true, getCurrentSyncToken: true }.merge(params))
    response = post("#{url}?#{query}", body, "https://photos.icloud.com")
    raise "iCloud answered HTTP #{response.code}" unless response.is_a?(Net::HTTPSuccess)

    JSON.parse(response.body)
  end

  def cloudkit_album(link)
    key = link[%r{/shared/album/([A-Za-z0-9_-]+)}, 1] or raise ArgumentError, "that isn't an iCloud shared album link"

    # The link's key opens the album's share, with a 20-minute pass for reading it and
    # the address of the server it lives on.
    share = cloudkit("#{cloudkit_base}/public/records/resolve", { shortGUIDs: [{ value: key }] }, sharing_url_key: key)
            .fetch("results", []).first.to_h
    pass = share["anonymousPublicAccess"]
    if share["serverErrorCode"] == "NOT_FOUND" || (pass.nil? && share["serverErrorCode"].nil?)
      raise Gone, "The iCloud album is gone, or no longer shared by link."
    end
    raise "iCloud couldn't open the album (#{share['serverErrorCode']})" unless pass

    # Each photo is a pair of records: a CPLAsset (its date and caption) and the CPLMaster
    # it points to (its files). They come 100 photos at a time, oldest first.
    url = "#{pass['databasePartition']}/database/1/com.apple.photos.cloud/production/shared/records/query"
    params = { sharing_url_key: key, publicAccessAuthToken: pass["token"] }
    records = []
    seen = Set.new
    loop do
      page = cloudkit(url, {
        query: {
          recordType: "CPLAssetAndMasterByAssetDateWithoutHiddenOrDeleted",
          filterBy: [
            { fieldName: "startRank", comparator: "EQUALS", fieldValue: { value: seen.size, type: "INT64" } },
            { fieldName: "direction", comparator: "EQUALS", fieldValue: { value: "ASCENDING", type: "STRING" } },
          ],
        },
        zoneID: share["zoneID"], resultsLimit: 200
      }, params).fetch("records", [])
      new_assets = page.select { |record| record["recordType"] == "CPLAsset" && seen.add?(record["recordName"]) }
      break if new_assets.empty? # the end, or Apple sent the same photos again

      records.concat(page)
    end

    masters = records.select { |record| record["recordType"] == "CPLMaster" }.to_h { |record| [record["recordName"], record] }
    photos = records.select { |record| record["recordType"] == "CPLAsset" }.filter_map do |asset|
      master = masters[asset.dig("fields", "masterRef", "value", "recordName")]
      next if master.nil? || master.dig("fields", "itemType", "value").to_s.match?(/movie|video|mpeg/)

      { "id" => clean_id(asset["recordName"]), "caption" => cloudkit_caption(asset), "date" => cloudkit_date(asset),
        "url" => cloudkit_download(asset, master) }
    end
    [share.dig("share", "fields", "cloudkit.title", "value").to_s, photos.uniq { |photo| photo["id"] },
     ->(list) { list.to_h { |photo| [photo["id"], photo["url"]] } }]
  end

  # The 2048-pixel JPEG, from the edited version if there is one (on the asset), else the
  # original (on the master); smaller ones if it's missing. The full-size original is left
  # alone: it's a large HEIC file.
  def cloudkit_download(asset, master)
    %w[resJPEGMedRes resJPEGFullRes resJPEGThumbRes].each do |size|
      [asset, master].each do |record|
        url = record.dig("fields", size, "value", "downloadURL")
        return url.sub("${f}", "photo.jpg") if url
      end
    end
    nil
  end

  # When it was taken, in the time zone where it was taken: "2026-12-27T18:05:00-07:00"
  def cloudkit_date(asset)
    taken = asset.dig("fields", "assetDate", "value") or return ""
    Time.at(taken / 1000, in: asset.dig("fields", "timeZoneOffset", "value").to_i).strftime("%FT%T%:z")
  end

  def cloudkit_caption(asset)
    encoded = asset.dig("fields", "captionEnc", "value") or return ""
    text = encoded.unpack1("m").force_encoding(Encoding::UTF_8)
    text.valid_encoding? && !text.start_with?("bplist") ? text.strip : ""
  end

  # ---- Older albums with a Public Website: https://www.icloud.com/sharedalbum/#<token> ----
  # (Ben Borgers' method)

  BASE62 = [*"0".."9", *"A".."Z", *"a".."z"].join.freeze

  def token_from(link)
    token = link.to_s.strip.split("#").last.to_s.split(";").first.to_s
    raise ArgumentError, "that isn't an iCloud shared album link" unless token.match?(/\A[A-Za-z0-9_-]{10,}\z/)

    token
  end

  # Each album lives on one of Apple's numbered servers, named by the token's first characters.
  def api_base(token)
    digits = token.start_with?("A") ? token[1] : token[1, 2]
    server = digits.each_char.reduce(0) { |n, char| (n * 62) + BASE62.index(char).to_i }
    stream_base(format("p%02d-sharedstreams.icloud.com", server), token)
  end

  def stream_base(host, token) = "https://#{host}/#{token}/sharedstreams/"
  def asset_url(item) = "https://#{item['url_location']}#{item['url_path']}"

  # The album's list of photos, and the address of the server it lives on.
  def stream(token)
    base = api_base(token)
    response = post("#{base}webstream", { streamCtag: nil }, "https://www.icloud.com")
    if response.code == "330" # the album is on another server, which Apple names
      host = JSON.parse(response.body)["X-Apple-MMe-Host"] || response["X-Apple-MMe-Host"]
      base = stream_base(host, token)
      response = post("#{base}webstream", { streamCtag: nil }, "https://www.icloud.com")
    end
    raise Gone, "The iCloud album is gone, or its Public Website is off." if response.code == "404"
    raise "iCloud answered HTTP #{response.code}" unless response.is_a?(Net::HTTPSuccess)

    [base, JSON.parse(response.body)]
  end

  # Download links for every version of the photos, by checksum. They expire within hours.
  def asset_urls(base, guids)
    guids.each_slice(25).with_object({}) do |batch, urls|
      response = post("#{base}webasseturls", { photoGuids: batch }, "https://www.icloud.com")
      raise "iCloud answered HTTP #{response.code} for the download links" unless response.is_a?(Net::HTTPSuccess)

      JSON.parse(response.body).fetch("items", {}).each { |checksum, item| urls[checksum] = asset_url(item) }
    end
  end

  # Apple keeps a few sizes of each photo; this picks the biggest.
  def largest(photo)
    photo.fetch("derivatives", {}).values.max_by { |d| [d["width"].to_i * d["height"].to_i, d["fileSize"].to_i] }
  end

  def shared_stream_album(link)
    base, album = stream(token_from(link))
    photos = album.fetch("photos", []).reject { |photo| photo["mediaAssetType"] == "video" }.map do |photo|
      { "id" => clean_id(photo["photoGuid"]), "caption" => photo["caption"].to_s.strip, "date" => photo["dateCreated"].to_s,
        "guid" => photo["photoGuid"], "checksum" => largest(photo)&.fetch("checksum", nil) }
    end
    links = lambda do |list|
      by_checksum = asset_urls(base, list.map { |photo| photo["guid"] })
      list.to_h { |photo| [photo["id"], by_checksum[photo["checksum"]]] }
    end
    [album["streamName"].to_s, photos, links]
  end

  # ---- Saving the photos ----

  # ImageMagick's command: "magick" from version 7, "convert" before.
  def image_magick
    @image_magick ||= %w[magick convert].find { |tool| system(tool, "-version", out: File::NULL, err: File::NULL) } ||
                      raise("ImageMagick is missing (on a Mac: brew install imagemagick)")
  end

  # Saves a copy as a progressive JPEG (it shows blurry, then sharpens as it loads), no
  # bigger than the size: upright, with every profile but the colour one taken out, which
  # removes the location and camera data.
  def save_copy(source, target, size:, quality:)
    partial = "#{target}.part.jpg"
    _, error, status = Open3.capture3(image_magick, source, "-auto-orient", "-resize", "#{size}x#{size}>",
                                      "+profile", "!icc,*", "-interlace", "Plane", "-quality", quality.to_s, partial)
    raise "ImageMagick couldn't read it: #{error.strip}" unless status.success?

    File.rename(partial, target)
  ensure
    FileUtils.rm_f(partial)
  end

  # A photo's two files: full size, and the grid's copy.
  def files_for(id) = [File.join(photo_dir, "#{id}.jpg"), File.join(photo_dir, "#{id}-thumb.jpg")]
  def saved?(id) = files_for(id).all? { |path| File.exist?(path) }

  # Saves one photo and its grid copy, unless an earlier run did, and returns its entry
  # in the list, or nil if it couldn't be saved this time.
  def save_photo(photo, url)
    id = photo["id"]
    raise "it has no id" if id.empty?

    full, thumb = files_for(id)
    unless saved?(id)
      raise "iCloud gave no download link" unless url

      download = File.join(photo_dir, "#{id}.download")
      File.binwrite(download, get(url))
      save_copy(download, full, **FULL)
      save_copy(download, thumb, **THUMB)
    end
    { "id" => id, "src" => "#{URL_PATH}/#{id}.jpg", "thumb" => "#{URL_PATH}/#{id}-thumb.jpg",
      "caption" => photo["caption"], "date" => photo["date"] }
  rescue StandardError => e
    warn "::warning::Skipped a photo (#{id}): #{e.message}"
    nil
  ensure
    FileUtils.rm_f(download) if download
  end

  def taken_at(entry)
    Time.iso8601(entry["date"])
  rescue ArgumentError
    Time.at(0)
  end

  # Brings the photos and the list in line with the album; returns how many photos it has.
  def update(link)
    name, photos, links_for = album(link)
    new_photos = photos.reject { |photo| saved?(photo["id"]) }
    urls = links_for.call(new_photos)
    image_magick unless new_photos.empty?
    FileUtils.mkdir_p(photo_dir)

    queue = Queue.new
    photos.each { |photo| queue << photo }
    queue.close
    saved = {}
    lock = Mutex.new
    Array.new(4) do # four downloads at a time
      Thread.new do
        while (photo = queue.pop)
          entry = save_photo(photo, urls[photo["id"]])
          lock.synchronize { saved[photo["id"]] = entry } if entry
        end
      end
    end.each(&:join)

    list = photos.filter_map { |photo| saved[photo["id"]] }.sort_by { |entry| taken_at(entry) }.reverse
    prune(list)
    write_data("name" => name, "photos" => list)
    list.size
  end

  # Deletes the files of photos no longer in the album, and anything half-written.
  def prune(list)
    keep = list.flat_map { |entry| [File.basename(entry["src"]), File.basename(entry["thumb"])] }
    Dir.children(photo_dir).each do |name|
      path = File.join(photo_dir, name)
      File.delete(path) if File.file?(path) && !keep.include?(name)
    end
  end

  def write_data(album)
    FileUtils.mkdir_p(File.dirname(data_file))
    File.write(data_file, "#{JSON.pretty_generate(album)}\n")
  end

  def clear
    FileUtils.rm_rf(photo_dir)
    write_data("name" => "", "photos" => [])
  end
end

if $PROGRAM_NAME == __FILE__
  link = ARGV[0] || ENV.fetch("ICLOUD_ALBUM", "")
  if link.strip.empty?
    puts "No album link (ICLOUD_ALBUM), so the photos stay as they are."
    exit
  end
  begin
    puts "The photos page has #{Album.update(link)} photos."
  rescue Album::Gone => e
    Album.clear
    warn "::warning::#{e.message} Its photos are off the site."
  rescue StandardError => e
    warn "::warning::Couldn't update the photos (#{e.message}), so they stay as they were."
  end
end
