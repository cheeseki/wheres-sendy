#!/usr/bin/env ruby
# frozen_string_literal: true

require 'webrick'
require 'json'
require 'open3'
require 'date'
require 'time'
require 'digest'
require 'securerandom'
require 'fileutils'
require 'socket'

ROOT_DIR = File.expand_path(__dir__)
PUBLIC_DIR = File.join(ROOT_DIR, 'public')
DATA_DIR = File.join(ROOT_DIR, 'data')
DB_PATH = File.join(DATA_DIR, 'wheres_sendy.db')
PORT = (ENV['PORT'] || 3001).to_i
HOST = ENV['HOST'] || '0.0.0.0'

FileUtils.mkdir_p(DATA_DIR)

class SendyDB
  VALID_STYLES = %w[boulder sport trad].freeze

  CRAG_CATALOG = [
    { 'name' => 'Red Rocks', 'sub' => 'Nevada · Las Vegas / 红岩', 'popular' => true, 'aliases' => %w[red\ rock red\ rocks red\ rock\ canyon calico kraft 红岩] },
    { 'name' => 'Bishop', 'sub' => 'California · Buttermilks / Happy Boulders', 'popular' => true, 'aliases' => %w[bishop buttermilks happy\ boulders sad\ boulders owens\ river\ gorge org] },
    { 'name' => 'Red River Gorge', 'sub' => 'Kentucky · RRG', 'popular' => true, 'aliases' => %w[red\ river\ gorge rrg red\ river slade] },
    { 'name' => 'Joshua Tree', 'sub' => 'California · J-Tree / 约书亚树', 'popular' => true, 'aliases' => %w[joshua\ tree jtree j-tree 约书亚树] },
    { 'name' => 'New River Gorge', 'sub' => 'West Virginia · NRG', 'popular' => false, 'aliases' => %w[new\ river\ gorge nrg new\ river fayetteville] },
    { 'name' => 'Yosemite', 'sub' => 'California · Valley / Tuolumne / 优胜美地', 'popular' => false, 'aliases' => %w[yosemite yosemite\ valley tuolumne 优胜美地] },
    { 'name' => 'Hueco Tanks', 'sub' => 'Texas · El Paso', 'popular' => false, 'aliases' => %w[hueco hueco\ tanks] },
    { 'name' => "Joe's Valley", 'sub' => 'Utah · Orangeville', 'popular' => false, 'aliases' => %w[joes\ valley joe's\ valley joes] },
    { 'name' => 'Smith Rock', 'sub' => 'Oregon · Terrebonne', 'popular' => false, 'aliases' => %w[smith\ rock smith] },
    { 'name' => 'Indian Creek', 'sub' => 'Utah · Moab', 'popular' => false, 'aliases' => %w[indian\ creek moab] },
    { 'name' => 'Rifle', 'sub' => 'Colorado · Rifle Mountain Park', 'popular' => false, 'aliases' => %w[rifle rifle\ mountain\ park] },
    { 'name' => 'RMNP / Chaos Canyon', 'sub' => 'Colorado · Estes Park', 'popular' => false, 'aliases' => %w[rmnp rocky\ mountain chaos\ canyon estes\ park] },
    { 'name' => 'Rumney', 'sub' => 'New Hampshire', 'popular' => false, 'aliases' => %w[rumney] },
    { 'name' => 'The Gunks', 'sub' => 'New York · New Paltz', 'popular' => false, 'aliases' => %w[gunks the\ gunks shawangunks new\ paltz] },
    { 'name' => 'Chattanooga', 'sub' => 'Tennessee · Stone Fort / Rocktown / HP40', 'popular' => false, 'aliases' => %w[chattanooga stone\ fort lrc little\ rock\ city rocktown hp40] },
    { 'name' => 'Squamish', 'sub' => 'BC, Canada', 'popular' => false, 'aliases' => %w[squamish] },
    { 'name' => 'El Potrero Chico', 'sub' => 'Mexico · EPC', 'popular' => false, 'aliases' => %w[el\ potrero\ chico potrero\ chico epc] },
    { 'name' => 'Fontainebleau', 'sub' => 'France · Bleau / 枫丹白露', 'popular' => false, 'aliases' => %w[fontainebleau font bleau 枫丹白露] },
    { 'name' => 'Kalymnos', 'sub' => 'Greece', 'popular' => false, 'aliases' => %w[kalymnos] },
    { 'name' => 'Yangshuo / 阳朔', 'sub' => 'Guangxi, China', 'popular' => false, 'aliases' => %w[yangshuo 阳朔] },
    { 'name' => 'Getu / 格凸', 'sub' => 'Guizhou, China', 'popular' => false, 'aliases' => %w[getu 格凸] },
    { 'name' => 'Liming / 黎明', 'sub' => 'Yunnan, China', 'popular' => false, 'aliases' => %w[liming 黎明] }
  ].freeze

  def initialize(path)
    @path = path
    @mutex = Mutex.new
    init_schema
  end

  def sql_str(value)
    return 'NULL' if value.nil?
    cleaned = value.to_s.delete("\0")
    "'#{cleaned.gsub("'", "''")}'"
  end

  def exec_sql(sql, json_output: false)
    @mutex.synchronize do
      args = ['sqlite3', '-cmd', '.timeout 5000']
      args << '-json' if json_output
      args << @path
      stdout, stderr, status = Open3.capture3(*args, stdin_data: sql)
      raise "SQLite error: #{stderr.strip}" unless status.success?
      if json_output
        stdout.strip.empty? ? [] : JSON.parse(stdout)
      else
        stdout
      end
    end
  end

  def today_cutoff_iso
    # 1-day timezone buffer so users in any timezone never lose today's plans prematurely
    (Time.now.utc - 86_400).strftime('%Y-%m-%d')
  end

  def purge_expired!
    cutoff = sql_str(today_cutoff_iso)
    exec_sql(<<~SQL)
      DELETE FROM trip_groups WHERE trip_id IN (SELECT id FROM trips WHERE end_date < #{cutoff});
      DELETE FROM trips WHERE end_date < #{cutoff};
      DELETE FROM daily_groups WHERE plan_id IN (SELECT id FROM daily_plans WHERE session_date < #{cutoff});
      DELETE FROM daily_plans WHERE session_date < #{cutoff};
    SQL
  end

  def find_taken_group_code(new_codes)
    codes = clean_group_codes(new_codes)
    return nil if codes.empty?
    purge_expired!
    codes.each do |gc|
      norm = sql_str(normalize_group(gc))
      tc = exec_sql("SELECT COUNT(*) AS c FROM trip_groups WHERE group_code_normalized = #{norm};", json_output: true).first['c'].to_i
      dc = exec_sql("SELECT COUNT(*) AS c FROM daily_groups WHERE group_code_normalized = #{norm};", json_output: true).first['c'].to_i
      return gc if tc > 0 || dc > 0
    end
    nil
  end

  def init_schema
    exec_sql(<<~SQL)
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS trips (
        id TEXT PRIMARY KEY,
        climber_name TEXT NOT NULL,
        crag TEXT NOT NULL,
        crag_normalized TEXT NOT NULL,
        start_date TEXT NOT NULL,
        end_date TEXT NOT NULL,
        styles TEXT NOT NULL DEFAULT '[]',
        notes TEXT NOT NULL DEFAULT '',
        contact TEXT NOT NULL DEFAULT '',
        group_codes TEXT NOT NULL DEFAULT '[]',
        passcode_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS trip_groups (
        trip_id TEXT NOT NULL,
        group_code TEXT NOT NULL,
        group_code_normalized TEXT NOT NULL,
        PRIMARY KEY (trip_id, group_code_normalized)
      );

      CREATE TABLE IF NOT EXISTS daily_plans (
        id TEXT PRIMARY KEY,
        climber_name TEXT NOT NULL,
        session_date TEXT NOT NULL,
        crag TEXT NOT NULL,
        crag_normalized TEXT NOT NULL,
        sector TEXT NOT NULL DEFAULT '',
        problems TEXT NOT NULL DEFAULT '[]',
        styles TEXT NOT NULL DEFAULT '[]',
        start_time TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        contact TEXT NOT NULL DEFAULT '',
        group_codes TEXT NOT NULL DEFAULT '[]',
        passcode_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS daily_groups (
        plan_id TEXT NOT NULL,
        group_code TEXT NOT NULL,
        group_code_normalized TEXT NOT NULL,
        PRIMARY KEY (plan_id, group_code_normalized)
      );

      CREATE INDEX IF NOT EXISTS idx_trips_end_date ON trips(end_date);
      CREATE INDEX IF NOT EXISTS idx_trip_groups_code ON trip_groups(group_code_normalized);
      CREATE INDEX IF NOT EXISTS idx_daily_date ON daily_plans(session_date);
      CREATE INDEX IF NOT EXISTS idx_daily_groups_code ON daily_groups(group_code_normalized);
    SQL
  end

  def hash_passcode(passcode)
    salt = SecureRandom.hex(8)
    digest = Digest::SHA256.hexdigest("#{salt}:#{passcode}")
    "#{salt}:#{digest}"
  end

  def verify_passcode(passcode, stored_hash)
    return false if passcode.nil? || stored_hash.nil?
    salt, expected = stored_hash.split(':', 2)
    return false if salt.nil? || expected.nil?
    Digest::SHA256.hexdigest("#{salt}:#{passcode}") == expected
  end

  def normalize_location(loc)
    loc.to_s.strip.downcase.gsub(/[-_]+/, ' ').gsub(/\s+/, ' ')
  end

  def normalize_group(code)
    code.to_s.strip.downcase
  end

  def canonical_crag(loc)
    norm = normalize_location(loc)
    return nil if norm.empty?
    parts = [norm] + norm.split('/').map(&:strip).reject(&:empty?)
    CRAG_CATALOG.each do |entry|
      en = normalize_location(entry['name'])
      aliases = Array(entry['aliases']).map { |a| normalize_location(a) }
      candidates = ([en] + en.split('/').map(&:strip) + aliases).uniq
      return entry['name'] if parts.any? { |p| candidates.include?(p) }
    end
    nil
  end

  def crags_match?(loc_a, loc_b)
    a = normalize_location(loc_a)
    b = normalize_location(loc_b)
    return false if a.empty? || b.empty?
    ca = canonical_crag(loc_a)
    cb = canonical_crag(loc_b)
    return ca == cb if ca && cb
    return true if a == b || a.include?(b) || b.include?(a)
    pa = a.split('/').map(&:strip).reject(&:empty?)
    pb = b.split('/').map(&:strip).reject(&:empty?)
    pa.any? { |x| pb.any? { |y| x == y || x.include?(y) || y.include?(x) } }
  end

  # Smart problem/route name normalization & fuzzy matching
  def normalize_problem(name)
    s = name.to_s.strip.downcase
    # Strip trailing climbing grades (V0-V17, 5.5-5.15d, 6a-9c+)
    s = s.gsub(/\s+\(?(?:v\d{1,2}[+-]?|5\.\d{1,2}[a-d]?[+-]?|[5-9][abc]\+?)\)?\z/i, '')
    # Remove apostrophes and punctuation
    s = s.gsub(/['’`".,!?()\[\]]/, '')
    s = s.gsub(/[-_\/]+/, ' ')
    # Strip leading article
    s = s.sub(/\A(?:the|a|an)\s+/, '')
    s = s.gsub(/\s+/, ' ').strip
    { 'clean' => s, 'spaceless' => s.delete(' '), 'tokens' => s.split(' ').reject(&:empty?) }
  end

  def levenshtein(a, b)
    return b.length if a.empty?
    return a.length if b.empty?
    return 99 if (a.length - b.length).abs > 3

    prev = (0..b.length).to_a
    a.each_char.with_index(1) do |ca, i|
      curr = [i]
      b.each_char.with_index(1) do |cb, j|
        cost = ca == cb ? 0 : 1
        curr << [curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost].min
      end
      prev = curr
    end
    prev[b.length]
  end

  def compare_problems(name_a, name_b)
    na = normalize_problem(name_a)
    nb = normalize_problem(name_b)
    return nil if na['spaceless'].empty? || nb['spaceless'].empty?

    if na['clean'] == nb['clean'] || na['spaceless'] == nb['spaceless']
      return { 'kind' => 'exact', 'score' => 100, 'a' => name_a, 'b' => name_b }
    end

    min_len = [na['spaceless'].length, nb['spaceless'].length].min
    if min_len >= 4 && (na['clean'].include?(nb['clean']) || nb['clean'].include?(na['clean']) ||
                        na['spaceless'].include?(nb['spaceless']) || nb['spaceless'].include?(na['spaceless']))
      return { 'kind' => 'fuzzy', 'score' => 88, 'a' => name_a, 'b' => name_b }
    end

    if min_len >= 5
      dist = levenshtein(na['spaceless'], nb['spaceless'])
      max_dist = min_len >= 8 ? 2 : 1
      if dist <= max_dist
        return { 'kind' => 'fuzzy', 'score' => dist == 1 ? 92 : 84, 'a' => name_a, 'b' => name_b }
      end
    end

    ta = na['tokens']
    tb = nb['tokens']
    if ta.any? && tb.any?
      inter = (ta & tb).length
      union = (ta | tb).length
      jaccard = union > 0 ? inter.to_f / union : 0.0
      if jaccard >= 0.6 && inter >= 1
        return { 'kind' => 'fuzzy', 'score' => (75 + jaccard * 20).round, 'a' => name_a, 'b' => name_b }
      end
    end

    nil
  end

  def clean_group_codes(raw)
    arr = raw.is_a?(Array) ? raw : raw.to_s.split(/[,，\n]+/)
    seen = {}
    out = []
    arr.each do |c|
      trimmed = c.to_s.strip
      next if trimmed.empty?
      norm = normalize_group(trimmed)
      next if seen[norm]
      seen[norm] = true
      out << trimmed
    end
    out
  end

  def clean_problems(raw)
    arr = raw.is_a?(Array) ? raw : raw.to_s.split(/[,，\n]+/)
    seen = {}
    out = []
    arr.each do |p|
      trimmed = p.to_s.strip
      next if trimmed.empty?
      key = trimmed.downcase
      next if seen[key]
      seen[key] = true
      out << trimmed[0, 80]
    end
    out
  end

  def format_trip(row)
    {
      'id' => row['id'],
      'type' => 'trip',
      'climber_name' => row['climber_name'],
      'crag' => row['crag'],
      'start_date' => row['start_date'],
      'end_date' => row['end_date'],
      'styles' => (JSON.parse(row['styles'].to_s) rescue []),
      'notes' => row['notes'].to_s,
      'contact' => row['contact'].to_s,
      'group_codes' => (JSON.parse(row['group_codes'].to_s) rescue []),
      'has_passcode' => !row['passcode_hash'].to_s.strip.empty?,
      'created_at' => row['created_at'],
      'updated_at' => row['updated_at']
    }
  end

  def format_daily(row)
    {
      'id' => row['id'],
      'type' => 'daily',
      'climber_name' => row['climber_name'],
      'session_date' => row['session_date'],
      'crag' => row['crag'],
      'sector' => row['sector'].to_s,
      'problems' => (JSON.parse(row['problems'].to_s) rescue []),
      'styles' => (JSON.parse(row['styles'].to_s) rescue []),
      'start_time' => row['start_time'].to_s,
      'notes' => row['notes'].to_s,
      'contact' => row['contact'].to_s,
      'group_codes' => (JSON.parse(row['group_codes'].to_s) rescue []),
      'has_passcode' => !row['passcode_hash'].to_s.strip.empty?,
      'created_at' => row['created_at'],
      'updated_at' => row['updated_at']
    }
  end

  def validate_trip(data, partial: false)
    errors = []
    if !partial || data.key?('climber_name')
      name = data['climber_name'].to_s.strip
      errors << 'Your name / nickname is required (max 50 chars).' if name.empty? || name.length > 50
    end
    if !partial || data.key?('crag')
      crag = data['crag'].to_s.strip
      errors << 'Climbing area / crag is required.' if crag.empty? || crag.length > 80
    end
    if !partial || data.key?('start_date') || data.key?('end_date')
      begin
        sd = Date.iso8601(data['start_date'].to_s)
        ed = Date.iso8601(data['end_date'].to_s)
        cutoff = Date.iso8601(today_cutoff_iso)
        errors << 'End date must be on or after start date.' if ed < sd
        errors << 'End date cannot be in the past.' if ed < cutoff
      rescue StandardError
        errors << 'Valid start_date and end_date (YYYY-MM-DD) are required.'
      end
    end
    if !partial || data.key?('styles')
      styles = Array(data['styles']).map(&:to_s).select { |s| VALID_STYLES.include?(s) }.uniq
      errors << 'Select at least one style (Boulder, Sport, or Trad).' if styles.empty?
    end
    codes = clean_group_codes(data['group_codes']) if !partial || data.key?('group_codes')
    if !partial || data.key?('group_codes')
      if codes.empty?
        errors << 'Add at least one Group Code so your crew can see this trip.'
      elsif codes.any? { |c| c.length < 2 || c.length > 40 }
        errors << 'Each Group Code must be 2–40 characters.'
      elsif codes.length > 10
        errors << 'You can apply up to 10 Group Codes.'
      end
    end
    unless partial
      passcode = data['passcode'].to_s.strip
      if !passcode.empty?
        if passcode.length < 3 || passcode.length > 40
          errors << 'Personal edit passcode must be 3–40 characters (or leave blank).'
        elsif codes && codes.any? { |c| normalize_group(c) == normalize_group(passcode) }
          errors << 'Personal edit passcode must be different from your Group Code(s).'
        end
      end
    end
    errors
  end

  def validate_daily(data, partial: false)
    errors = []
    if !partial || data.key?('climber_name')
      name = data['climber_name'].to_s.strip
      errors << 'Your name / nickname is required (max 50 chars).' if name.empty? || name.length > 50
    end
    if !partial || data.key?('session_date')
      begin
        d = Date.iso8601(data['session_date'].to_s)
        cutoff = Date.iso8601(today_cutoff_iso)
        errors << 'Date cannot be in the past.' if d < cutoff
      rescue StandardError
        errors << 'A valid date (YYYY-MM-DD) is required.'
      end
    end
    if !partial || data.key?('crag')
      crag = data['crag'].to_s.strip
      errors << 'Climbing area / crag is required.' if crag.empty? || crag.length > 80
    end
    if !partial || data.key?('problems')
      probs = clean_problems(data['problems'])
      errors << 'Add at least one target boulder / route name.' if probs.empty?
      errors << 'Up to 20 problems per daily plan.' if probs.length > 20
    end
    codes = clean_group_codes(data['group_codes']) if !partial || data.key?('group_codes')
    if !partial || data.key?('group_codes')
      if codes.empty?
        errors << 'Add at least one Group Code so your crew can see this plan.'
      elsif codes.any? { |c| c.length < 2 || c.length > 40 }
        errors << 'Each Group Code must be 2–40 characters.'
      elsif codes.length > 10
        errors << 'You can apply up to 10 Group Codes.'
      end
    end
    unless partial
      passcode = data['passcode'].to_s.strip
      if !passcode.empty?
        if passcode.length < 3 || passcode.length > 40
          errors << 'Personal edit passcode must be 3–40 characters (or leave blank).'
        elsif codes && codes.any? { |c| normalize_group(c) == normalize_group(passcode) }
          errors << 'Personal edit passcode must be different from your Group Code(s).'
        end
      end
    end
    errors
  end

  def create_trip(data)
    purge_expired!
    errors = validate_trip(data, partial: false)
    return [nil, errors] unless errors.empty?

    new_codes = if data['new_group_codes'].is_a?(Array)
                  data['new_group_codes']
                elsif data['group_mode'] == 'create'
                  data['group_codes']
                else
                  []
                end
    taken = find_taken_group_code(new_codes)
    if taken
      return [:conflict, [taken, "Group code \"#{taken}\" is already active. Please choose another code, or switch to \"Join Existing Group\"."]]
    end

    id = SecureRandom.hex(6)
    now = Time.now.utc.iso8601
    crag = data['crag'].to_s.strip
    styles = Array(data['styles']).map(&:to_s).select { |s| VALID_STYLES.include?(s) }.uniq
    codes = clean_group_codes(data['group_codes'])

    passcode = data['passcode'].to_s.strip
    passcode_hash = passcode.empty? ? '' : hash_passcode(passcode)

    sql = +<<~SQL
      INSERT INTO trips (
        id, climber_name, crag, crag_normalized, start_date, end_date,
        styles, notes, contact, group_codes, passcode_hash, created_at, updated_at
      ) VALUES (
        #{sql_str(id)}, #{sql_str(data['climber_name'].to_s.strip)},
        #{sql_str(crag)}, #{sql_str(normalize_location(crag))},
        #{sql_str(data['start_date'].to_s.strip)}, #{sql_str(data['end_date'].to_s.strip)},
        #{sql_str(JSON.generate(styles))}, #{sql_str(data['notes'].to_s.strip[0, 600])},
        #{sql_str(data['contact'].to_s.strip[0, 200])}, #{sql_str(JSON.generate(codes))},
        #{sql_str(passcode_hash)},
        #{sql_str(now)}, #{sql_str(now)}
      );
    SQL
    codes.each do |gc|
      sql << "INSERT OR IGNORE INTO trip_groups (trip_id, group_code, group_code_normalized) VALUES (#{sql_str(id)}, #{sql_str(gc)}, #{sql_str(normalize_group(gc))});\n"
    end
    exec_sql(sql)

    [find_trip(id), []]
  end

  def create_daily(data)
    purge_expired!
    errors = validate_daily(data, partial: false)
    return [nil, errors] unless errors.empty?

    new_codes = if data['new_group_codes'].is_a?(Array)
                  data['new_group_codes']
                elsif data['group_mode'] == 'create'
                  data['group_codes']
                else
                  []
                end
    taken = find_taken_group_code(new_codes)
    if taken
      return [:conflict, [taken, "Group code \"#{taken}\" is already active. Please choose another code, or switch to \"Join Existing Group\"."]]
    end

    id = SecureRandom.hex(6)
    now = Time.now.utc.iso8601
    crag = data['crag'].to_s.strip
    probs = clean_problems(data['problems'])
    styles = Array(data['styles']).map(&:to_s).select { |s| VALID_STYLES.include?(s) }.uniq
    codes = clean_group_codes(data['group_codes'])

    passcode = data['passcode'].to_s.strip
    passcode_hash = passcode.empty? ? '' : hash_passcode(passcode)

    sql = +<<~SQL
      INSERT INTO daily_plans (
        id, climber_name, session_date, crag, crag_normalized, sector,
        problems, styles, start_time, notes, contact, group_codes,
        passcode_hash, created_at, updated_at
      ) VALUES (
        #{sql_str(id)}, #{sql_str(data['climber_name'].to_s.strip)},
        #{sql_str(data['session_date'].to_s.strip)}, #{sql_str(crag)},
        #{sql_str(normalize_location(crag))}, #{sql_str(data['sector'].to_s.strip[0, 80])},
        #{sql_str(JSON.generate(probs))}, #{sql_str(JSON.generate(styles))},
        #{sql_str(data['start_time'].to_s.strip[0, 40])}, #{sql_str(data['notes'].to_s.strip[0, 600])},
        #{sql_str(data['contact'].to_s.strip[0, 200])}, #{sql_str(JSON.generate(codes))},
        #{sql_str(passcode_hash)},
        #{sql_str(now)}, #{sql_str(now)}
      );
    SQL
    codes.each do |gc|
      sql << "INSERT OR IGNORE INTO daily_groups (plan_id, group_code, group_code_normalized) VALUES (#{sql_str(id)}, #{sql_str(gc)}, #{sql_str(normalize_group(gc))});\n"
    end
    exec_sql(sql)

    [find_daily(id), []]
  end

  def find_trip(id, include_secret: false)
    cols = 'id, climber_name, crag, start_date, end_date, styles, notes, contact, group_codes, passcode_hash, created_at, updated_at'
    rows = exec_sql("SELECT #{cols} FROM trips WHERE id = #{sql_str(id)} LIMIT 1;", json_output: true)
    return nil if rows.empty?
    out = format_trip(rows.first)
    out['passcode_hash'] = rows.first['passcode_hash'] if include_secret
    out
  end

  def find_daily(id, include_secret: false)
    cols = 'id, climber_name, session_date, crag, sector, problems, styles, start_time, notes, contact, group_codes, passcode_hash, created_at, updated_at'
    rows = exec_sql("SELECT #{cols} FROM daily_plans WHERE id = #{sql_str(id)} LIMIT 1;", json_output: true)
    return nil if rows.empty?
    out = format_daily(rows.first)
    out['passcode_hash'] = rows.first['passcode_hash'] if include_secret
    out
  end

  def authorized_for_entry?(existing, passcode, group_code = nil)
    stored = existing['passcode_hash'].to_s.strip
    if stored.empty?
      return true if group_code.to_s.strip.empty?
      gc_norm = normalize_group(group_code)
      return Array(existing['group_codes']).any? { |c| normalize_group(c) == gc_norm }
    end
    verify_passcode(passcode.to_s.strip, stored)
  end

  def update_trip(id, data)
    existing = find_trip(id, include_secret: true)
    return [:not_found, ['Trip not found.']] unless existing
    return [:unauthorized, ['Incorrect personal passcode.']] unless authorized_for_entry?(existing, data['passcode'], data['group_code'])

    merged = {
      'climber_name' => data.key?('climber_name') ? data['climber_name'] : existing['climber_name'],
      'crag' => data.key?('crag') ? data['crag'] : existing['crag'],
      'start_date' => data.key?('start_date') ? data['start_date'] : existing['start_date'],
      'end_date' => data.key?('end_date') ? data['end_date'] : existing['end_date'],
      'styles' => data.key?('styles') ? data['styles'] : existing['styles'],
      'notes' => data.key?('notes') ? data['notes'] : existing['notes'],
      'contact' => data.key?('contact') ? data['contact'] : existing['contact'],
      'group_codes' => data.key?('group_codes') ? data['group_codes'] : existing['group_codes']
    }
    errors = validate_trip(merged, partial: true)
    return [:bad_request, errors] unless errors.empty?

    crag = merged['crag'].to_s.strip
    styles = Array(merged['styles']).map(&:to_s).select { |s| VALID_STYLES.include?(s) }.uniq
    codes = clean_group_codes(merged['group_codes'])
    now = Time.now.utc.iso8601

    sql = +<<~SQL
      UPDATE trips SET
        climber_name = #{sql_str(merged['climber_name'].to_s.strip)},
        crag = #{sql_str(crag)},
        crag_normalized = #{sql_str(normalize_location(crag))},
        start_date = #{sql_str(merged['start_date'].to_s.strip)},
        end_date = #{sql_str(merged['end_date'].to_s.strip)},
        styles = #{sql_str(JSON.generate(styles))},
        notes = #{sql_str(merged['notes'].to_s.strip[0, 600])},
        contact = #{sql_str(merged['contact'].to_s.strip[0, 200])},
        group_codes = #{sql_str(JSON.generate(codes))},
        updated_at = #{sql_str(now)}
      WHERE id = #{sql_str(id)};
      DELETE FROM trip_groups WHERE trip_id = #{sql_str(id)};
    SQL
    codes.each do |gc|
      sql << "INSERT OR IGNORE INTO trip_groups (trip_id, group_code, group_code_normalized) VALUES (#{sql_str(id)}, #{sql_str(gc)}, #{sql_str(normalize_group(gc))});\n"
    end
    exec_sql(sql)

    [:ok, find_trip(id)]
  end

  def delete_trip(id, passcode, group_code = nil)
    existing = find_trip(id, include_secret: true)
    return [:not_found, ['Trip not found.']] unless existing
    return [:unauthorized, ['Incorrect personal passcode.']] unless authorized_for_entry?(existing, passcode, group_code)

    exec_sql("DELETE FROM trip_groups WHERE trip_id = #{sql_str(id)}; DELETE FROM trips WHERE id = #{sql_str(id)};")
    [:ok, { 'deleted' => true, 'id' => id }]
  end

  def update_daily(id, data)
    existing = find_daily(id, include_secret: true)
    return [:not_found, ['Daily plan not found.']] unless existing
    return [:unauthorized, ['Incorrect personal passcode.']] unless authorized_for_entry?(existing, data['passcode'], data['group_code'])

    merged = {
      'climber_name' => data.key?('climber_name') ? data['climber_name'] : existing['climber_name'],
      'session_date' => data.key?('session_date') ? data['session_date'] : existing['session_date'],
      'crag' => data.key?('crag') ? data['crag'] : existing['crag'],
      'sector' => data.key?('sector') ? data['sector'] : existing['sector'],
      'problems' => data.key?('problems') ? data['problems'] : existing['problems'],
      'styles' => data.key?('styles') ? data['styles'] : existing['styles'],
      'start_time' => data.key?('start_time') ? data['start_time'] : existing['start_time'],
      'notes' => data.key?('notes') ? data['notes'] : existing['notes'],
      'contact' => data.key?('contact') ? data['contact'] : existing['contact'],
      'group_codes' => data.key?('group_codes') ? data['group_codes'] : existing['group_codes']
    }
    errors = validate_daily(merged, partial: true)
    return [:bad_request, errors] unless errors.empty?

    crag = merged['crag'].to_s.strip
    probs = clean_problems(merged['problems'])
    styles = Array(merged['styles']).map(&:to_s).select { |s| VALID_STYLES.include?(s) }.uniq
    codes = clean_group_codes(merged['group_codes'])
    now = Time.now.utc.iso8601

    sql = +<<~SQL
      UPDATE daily_plans SET
        climber_name = #{sql_str(merged['climber_name'].to_s.strip)},
        session_date = #{sql_str(merged['session_date'].to_s.strip)},
        crag = #{sql_str(crag)},
        crag_normalized = #{sql_str(normalize_location(crag))},
        sector = #{sql_str(merged['sector'].to_s.strip[0, 80])},
        problems = #{sql_str(JSON.generate(probs))},
        styles = #{sql_str(JSON.generate(styles))},
        start_time = #{sql_str(merged['start_time'].to_s.strip[0, 40])},
        notes = #{sql_str(merged['notes'].to_s.strip[0, 600])},
        contact = #{sql_str(merged['contact'].to_s.strip[0, 200])},
        group_codes = #{sql_str(JSON.generate(codes))},
        updated_at = #{sql_str(now)}
      WHERE id = #{sql_str(id)};
      DELETE FROM daily_groups WHERE plan_id = #{sql_str(id)};
    SQL
    codes.each do |gc|
      sql << "INSERT OR IGNORE INTO daily_groups (plan_id, group_code, group_code_normalized) VALUES (#{sql_str(id)}, #{sql_str(gc)}, #{sql_str(normalize_group(gc))});\n"
    end
    exec_sql(sql)

    [:ok, find_daily(id)]
  end

  def delete_daily(id, passcode, group_code = nil)
    existing = find_daily(id, include_secret: true)
    return [:not_found, ['Daily plan not found.']] unless existing
    return [:unauthorized, ['Incorrect personal passcode.']] unless authorized_for_entry?(existing, passcode, group_code)

    exec_sql("DELETE FROM daily_groups WHERE plan_id = #{sql_str(id)}; DELETE FROM daily_plans WHERE id = #{sql_str(id)};")
    [:ok, { 'deleted' => true, 'id' => id }]
  end

  def leave_daily_problem(id, problem, passcode, group_code = nil)
    existing = find_daily(id, include_secret: true)
    return [:not_found, ['Daily plan not found.']] unless existing
    return [:unauthorized, ['Incorrect personal passcode.']] unless authorized_for_entry?(existing, passcode, group_code)

    remaining = Array(existing['problems']).reject { |p| p.downcase == problem.to_s.strip.downcase || compare_problems(p, problem) }
    if remaining.empty?
      exec_sql("DELETE FROM daily_groups WHERE plan_id = #{sql_str(id)}; DELETE FROM daily_plans WHERE id = #{sql_str(id)};")
      return [:ok, { 'deleted' => true, 'id' => id }]
    end

    now = Time.now.utc.iso8601
    exec_sql("UPDATE daily_plans SET problems = #{sql_str(JSON.generate(remaining))}, updated_at = #{sql_str(now)} WHERE id = #{sql_str(id)};")
    [:ok, { 'deleted' => false, 'plan' => find_daily(id) }]
  end

  def group_trips(group_code)
    norm = normalize_group(group_code)
    rows = exec_sql(<<~SQL, json_output: true)
      SELECT t.id, t.climber_name, t.crag, t.start_date, t.end_date, t.styles,
             t.notes, t.contact, t.group_codes, t.passcode_hash, t.created_at, t.updated_at
      FROM trips t
      INNER JOIN trip_groups tg ON tg.trip_id = t.id
      WHERE tg.group_code_normalized = #{sql_str(norm)} AND t.end_date >= #{sql_str(today_cutoff_iso)}
      ORDER BY t.start_date ASC, t.created_at DESC;
    SQL
    rows.map { |r| format_trip(r) }
  end

  def group_daily_plans(group_code)
    norm = normalize_group(group_code)
    rows = exec_sql(<<~SQL, json_output: true)
      SELECT d.id, d.climber_name, d.session_date, d.crag, d.sector, d.problems,
             d.styles, d.start_time, d.notes, d.contact, d.group_codes, d.passcode_hash, d.created_at, d.updated_at
      FROM daily_plans d
      INNER JOIN daily_groups dg ON dg.plan_id = d.id
      WHERE dg.group_code_normalized = #{sql_str(norm)} AND d.session_date >= #{sql_str(today_cutoff_iso)}
      ORDER BY d.session_date ASC, d.created_at DESC;
    SQL
    rows.map { |r| format_daily(r) }
  end

  def compute_trip_overlaps(target_trip, pool)
    t_s = Date.iso8601(target_trip['start_date'])
    t_e = Date.iso8601(target_trip['end_date'])
    out = []
    pool.each do |other|
      next if other['id'] == target_trip['id']
      next unless crags_match?(target_trip['crag'], other['crag'])
      o_s = Date.iso8601(other['start_date'])
      o_e = Date.iso8601(other['end_date'])
      ov_s = [t_s, o_s].max
      ov_e = [t_e, o_e].min
      days = (ov_e - ov_s).to_i + 1
      next if days < 1
      shared_styles = Array(target_trip['styles']) & Array(other['styles'])
      out << {
        'trip' => other,
        'overlap_start' => ov_s.iso8601,
        'overlap_end' => ov_e.iso8601,
        'overlap_days' => days,
        'shared_styles' => shared_styles
      }
    end
    out.sort_by { |x| [-x['shared_styles'].length, -x['overlap_days'], x['overlap_start']] }
  end

  def compute_daily_matches(target_plan, pool)
    out = []
    pool.each do |other|
      next if other['id'] == target_plan['id']
      next unless other['session_date'] == target_plan['session_date']

      same_crag = crags_match?(target_plan['crag'], other['crag'])
      matched_problems = []
      Array(target_plan['problems']).each do |pa|
        Array(other['problems']).each do |pb|
          cmp = compare_problems(pa, pb)
          matched_problems << cmp if cmp
        end
      end

      next if matched_problems.empty? && !same_crag

      best = matched_problems.max_by { |x| x['score'] }
      match_kind = if best
                     best['kind'] # 'exact' or 'fuzzy'
                   else
                     'same_area'
                   end
      score = best ? best['score'] : 60

      out << {
        'plan' => other,
        'match_kind' => match_kind,
        'score' => score,
        'same_crag' => same_crag,
        'matched_problems' => matched_problems
      }
    end
    out.sort_by { |x| [-x['score'], x['plan']['climber_name'].to_s.downcase] }
  end

  def compute_group_problem_clusters(plans)
    clusters = []
    by_date = plans.group_by { |p| p['session_date'] }
    by_date.each do |date, day_plans|
      next if day_plans.length < 2
      groups = []
      day_plans.each do |plan|
        Array(plan['problems']).each do |prob|
          placed = false
          groups.each do |g|
            next unless crags_match?(g['crag'], plan['crag'])
            if compare_problems(g['label'], prob)
              g['members'] << { 'plan_id' => plan['id'], 'climber_name' => plan['climber_name'], 'problem' => prob, 'contact' => plan['contact'] } unless g['members'].any? { |m| m['plan_id'] == plan['id'] }
              placed = true
              break
            end
          end
          unless placed
            groups << {
              'session_date' => date,
              'crag' => plan['crag'],
              'label' => prob,
              'members' => [{ 'plan_id' => plan['id'], 'climber_name' => plan['climber_name'], 'problem' => prob, 'contact' => plan['contact'] }]
            }
          end
        end
      end
      groups.select { |g| g['members'].length >= 2 }.each { |g| clusters << g }
    end
    clusters.sort_by { |c| [c['session_date'], -c['members'].length, c['label'].downcase] }
  end

  def lookup_group_view(group_code)
    trips = group_trips(group_code)
    daily = group_daily_plans(group_code)
    return nil if trips.empty? && daily.empty?

    display_code = group_code.to_s.strip
    first_with_code = (trips + daily).find { |e| Array(e['group_codes']).any? { |c| normalize_group(c) == normalize_group(group_code) } }
    if first_with_code
      found_c = Array(first_with_code['group_codes']).find { |c| normalize_group(c) == normalize_group(group_code) }
      display_code = found_c if found_c
    end

    trips_enriched = trips.map do |t|
      overlaps = compute_trip_overlaps(t, trips)
      t.merge('overlap_count' => overlaps.length, 'overlapping_names' => overlaps.map { |o| o['trip']['climber_name'] }.uniq)
    end

    daily_enriched = daily.map do |d|
      matches = compute_daily_matches(d, daily)
      matched_names = []
      matches.each do |m|
        m['matched_problems'].each { |mp| matched_names << mp['a'] }
      end
      d.merge(
        'matched_problem_names' => matched_names.uniq,
        'match_count' => matches.length
      )
    end

    problem_suggestions = daily.flat_map { |d| Array(d['problems']) }.uniq.sort_by(&:downcase)

    {
      'mode' => 'group',
      'group_code' => display_code,
      'trips' => trips_enriched,
      'daily_plans' => daily_enriched,
      'problem_clusters' => compute_group_problem_clusters(daily),
      'problem_suggestions' => problem_suggestions
    }
  end

  def lookup_by_code(code)
    trimmed = code.to_s.strip
    return nil if trimmed.empty?

    # 1. Check personal passcode across active trips & daily plans
    trip_rows = exec_sql("SELECT * FROM trips WHERE end_date >= #{sql_str(today_cutoff_iso)} ORDER BY start_date ASC;", json_output: true)
    my_trips = trip_rows.select { |r| verify_passcode(trimmed, r['passcode_hash']) }.map { |r| format_trip(r) }

    daily_rows = exec_sql("SELECT * FROM daily_plans WHERE session_date >= #{sql_str(today_cutoff_iso)} ORDER BY session_date ASC;", json_output: true)
    my_daily = daily_rows.select { |r| verify_passcode(trimmed, r['passcode_hash']) }.map { |r| format_daily(r) }

    if my_trips.any? || my_daily.any?
      trip_entries = my_trips.map do |t|
        pool = Array(t['group_codes']).flat_map { |gc| group_trips(gc) }.uniq { |x| x['id'] }
        { 'trip' => t, 'overlaps' => compute_trip_overlaps(t, pool) }
      end
      daily_entries = my_daily.map do |d|
        pool = Array(d['group_codes']).flat_map { |gc| group_daily_plans(gc) }.uniq { |x| x['id'] }
        { 'plan' => d, 'matches' => compute_daily_matches(d, pool) }
      end
      return { 'mode' => 'personal', 'trips' => trip_entries, 'daily_plans' => daily_entries }
    end

    # 2. Otherwise check group code
    lookup_group_view(trimmed)
  end

  def suggestions_for_group(group_code)
    norm = normalize_group(group_code)
    return { 'crags' => CRAG_CATALOG, 'problems' => [] } if norm.empty?

    trips = group_trips(norm)
    daily = group_daily_plans(norm)
    crags = CRAG_CATALOG.map(&:dup)
    (trips + daily).each do |e|
      name = e['crag'].to_s.strip
      next if name.empty? || canonical_crag(name)
      next if crags.any? { |c| normalize_location(c['name']) == normalize_location(name) }
      crags << { 'name' => name, 'sub' => 'In your group · 圈内已有', 'popular' => false, 'aliases' => [normalize_location(name)] }
    end
    problems = daily.flat_map { |d| Array(d['problems']) }.uniq.sort_by(&:downcase)
    { 'crags' => crags, 'problems' => problems }
  end
end

def json_response(res, status, payload)
  res.status = status
  res['Content-Type'] = 'application/json; charset=utf-8'
  res['Cache-Control'] = 'no-store'
  res.body = JSON.generate(payload)
end

def parse_json_body(req)
  return {} if req.body.nil? || req.body.strip.empty?
  JSON.parse(req.body)
rescue JSON::ParserError
  nil
end

def local_lan_ips
  Socket.ip_address_list
        .select { |addr| addr.ipv4? && !addr.ipv4_loopback? && !addr.ipv4_multicast? }
        .map(&:ip_address)
        .uniq
rescue StandardError
  []
end

def build_server(db, host: HOST, port: PORT)
  server = WEBrick::HTTPServer.new(
    BindAddress: host,
    Port: port,
    DocumentRoot: PUBLIC_DIR,
    AccessLog: [],
    Logger: WEBrick::Log.new($stderr, WEBrick::Log::WARN)
  )

  server.mount_proc '/api' do |req, res|
    path = req.path.sub(%r{^/api}, '')
    path = '/' if path.empty?

    begin
      case [req.request_method, path]
      when ['GET', '/health']
        json_response(res, 200, { 'ok' => true, 'time' => Time.now.utc.iso8601 })

      when ['GET', '/suggestions']
        db.purge_expired!
        json_response(res, 200, db.suggestions_for_group(req.query['group_code']))

      when ['POST', '/lookup']
        db.purge_expired!
        data = parse_json_body(req)
        code = data && data['code'].to_s.strip
        if code.nil? || code.empty?
          json_response(res, 400, { 'error' => 'Please enter a Group Code or Personal Passcode.' })
          next
        end
        result = db.lookup_by_code(code)
        if result.nil?
          json_response(res, 404, { 'error' => 'No group or entry found for that code yet.' })
        else
          json_response(res, 200, result)
        end

      when ['POST', '/trips']
        data = parse_json_body(req)
        if data.nil?
          json_response(res, 400, { 'error' => 'Invalid JSON body.' })
          next
        end
        trip, errors = db.create_trip(data)
        if trip == :conflict
          json_response(res, 409, { 'error_code' => 'GROUP_CODE_TAKEN', 'group_code' => errors[0], 'error' => errors[1] })
        elsif errors.any?
          json_response(res, 400, { 'errors' => errors, 'error' => errors.first })
        else
          pool = Array(trip['group_codes']).flat_map { |gc| db.group_trips(gc) }.uniq { |x| x['id'] }
          overlaps = db.compute_trip_overlaps(trip, pool)
          json_response(res, 201, { 'trip' => trip, 'overlaps' => overlaps })
        end

      when ['POST', '/daily']
        data = parse_json_body(req)
        if data.nil?
          json_response(res, 400, { 'error' => 'Invalid JSON body.' })
          next
        end
        plan, errors = db.create_daily(data)
        if plan == :conflict
          json_response(res, 409, { 'error_code' => 'GROUP_CODE_TAKEN', 'group_code' => errors[0], 'error' => errors[1] })
        elsif errors.any?
          json_response(res, 400, { 'errors' => errors, 'error' => errors.first })
        else
          pool = Array(plan['group_codes']).flat_map { |gc| db.group_daily_plans(gc) }.uniq { |x| x['id'] }
          matches = db.compute_daily_matches(plan, pool)
          json_response(res, 201, { 'plan' => plan, 'matches' => matches })
        end

      else
        if path =~ %r{^/trips/([a-f0-9]+)$}
          id = Regexp.last_match(1)
          case req.request_method
          when 'PUT', 'PATCH'
            data = parse_json_body(req) || {}
            code, result = db.update_trip(id, data)
            case code
            when :ok then json_response(res, 200, { 'trip' => result })
            when :not_found then json_response(res, 404, { 'error' => result.first })
            when :unauthorized then json_response(res, 403, { 'error' => result.first })
            else json_response(res, 400, { 'error' => result.first })
            end
          when 'DELETE'
            data = parse_json_body(req) || {}
            code, result = db.delete_trip(id, data['passcode'] || req.query['passcode'], data['group_code'])
            case code
            when :ok then json_response(res, 200, result)
            when :not_found then json_response(res, 404, { 'error' => result.first })
            when :unauthorized then json_response(res, 403, { 'error' => result.first })
            end
          else
            json_response(res, 405, { 'error' => 'Method not allowed.' })
          end
        elsif path =~ %r{^/daily/([a-f0-9]+)/leave$} && req.request_method == 'POST'
          id = Regexp.last_match(1)
          data = parse_json_body(req) || {}
          code, result = db.leave_daily_problem(id, data['problem'], data['passcode'], data['group_code'])
          case code
          when :ok then json_response(res, 200, result)
          when :not_found then json_response(res, 404, { 'error' => result.first })
          when :unauthorized then json_response(res, 403, { 'error' => result.first })
          end
        elsif path =~ %r{^/daily/([a-f0-9]+)$}
          id = Regexp.last_match(1)
          case req.request_method
          when 'PUT', 'PATCH'
            data = parse_json_body(req) || {}
            code, result = db.update_daily(id, data)
            case code
            when :ok then json_response(res, 200, { 'plan' => result })
            when :not_found then json_response(res, 404, { 'error' => result.first })
            when :unauthorized then json_response(res, 403, { 'error' => result.first })
            else json_response(res, 400, { 'error' => result.first })
            end
          when 'DELETE'
            data = parse_json_body(req) || {}
            code, result = db.delete_daily(id, data['passcode'] || req.query['passcode'], data['group_code'])
            case code
            when :ok then json_response(res, 200, result)
            when :not_found then json_response(res, 404, { 'error' => result.first })
            when :unauthorized then json_response(res, 403, { 'error' => result.first })
            end
          else
            json_response(res, 405, { 'error' => 'Method not allowed.' })
          end
        else
          json_response(res, 404, { 'error' => 'API endpoint not found.' })
        end
      end
    rescue StandardError => e
      warn "[API Error] #{e.class}: #{e.message}"
      json_response(res, 500, { 'error' => 'Internal server error.' })
    end
  end

  server
end

if __FILE__ == $PROGRAM_NAME
  db = SendyDB.new(DB_PATH)
  server = build_server(db)
  trap('INT') { server.shutdown }
  trap('TERM') { server.shutdown }

  puts "=========================================="
  puts "  Where's Sendy? Server Running!"
  puts "  Local:  http://localhost:#{PORT}"
  local_lan_ips.each do |ip|
    puts "  Phone (same Wi-Fi): http://#{ip}:#{PORT}"
  end
  puts "  Database: #{DB_PATH}"
  puts "=========================================="

  server.start
end
