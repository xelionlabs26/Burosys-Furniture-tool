# Burosys Space Planner: turn SketchUp files into GLB models for the planner.
#
# How to run (SketchUp 2025 or newer):
#   1. Put the .skp files in one folder.
#   2. In SketchUp: Extensions > Developer > Ruby Console.
#   3. Paste this whole file into the console and press Enter, or type
#        load 'C:/path/to/export-glb.rb'
#   4. Pick the folder when asked. The GLB files are written to a "glb" folder inside it,
#      named with the planner's product codes, and a message lists what was exported.
#
# Files whose names match a product below get that product's code. Any other file keeps its
# own name in lower case with hyphens, and becomes a new product in the planner.

module BurosysExport
  CODES = {
    'flexi 4 user sharing' => 'flexi-sharing-4',
    'flexi non sharing'    => 'flexi-linear-2',
    'drawer pedestal'      => 'dp-3',
    'loop meeting'         => 'loop-meeting',
    'loop cabin'           => 'loop-cabin',
    'echo chair'           => 'echo',
    'l1200 x d400'         => 'lhs-1200',
    'l800 x d400'          => 'fhs-800',
  }.freeze

  def self.code_for(file)
    base = File.basename(file, '.*').downcase.gsub(/\s+/, ' ')
    key = CODES.keys.find { |k| base.include?(k) }
    key ? CODES[key] : base.gsub(/[^a-z0-9]+/, '-').gsub(/^-|-$/, '')
  end

  def self.run
    dir = UI.select_directory(title: 'Folder with the Burosys .skp files')
    return unless dir
    out = File.join(dir, 'glb')
    Dir.mkdir(out) unless Dir.exist?(out)
    files = Dir.glob(File.join(dir, '*.skp')).sort
    if files.empty?
      UI.messagebox("No .skp files in #{dir}")
      return
    end
    report = files.map do |f|
      code = code_for(f)
      begin
        Sketchup.open_file(f)
        model = Sketchup.active_model
        target = File.join(out, "#{code}.glb")
        ok = model.export(target, false)
        size = ok && File.exist?(target) ? format('%.1f MB', File.size(target) / 1_048_576.0) : nil
        size ? "#{code}.glb  (#{size})" : "#{File.basename(f)}: export FAILED"
      rescue StandardError => e
        "#{File.basename(f)}: #{e.message}"
      end
    end
    UI.messagebox("Exported to #{out}\n\n" + report.join("\n"))
  end
end

BurosysExport.run
