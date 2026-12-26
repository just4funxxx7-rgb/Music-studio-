import { VoiceTrainingProfile } from './voiceDsp';
import { slugify } from './rightsDocs';

function mdCell(lines: string[]) {
  return {
    cell_type: 'markdown',
    metadata: {},
    source: lines.map((l, i) => (i < lines.length - 1 ? `${l}\n` : l)),
  };
}

function codeCell(lines: string[]) {
  return {
    cell_type: 'code',
    execution_count: null,
    metadata: {},
    outputs: [],
    source: lines.map((l, i) => (i < lines.length - 1 ? `${l}\n` : l)),
  };
}

function wrapNotebook(cells: Array<Record<string, unknown>>) {
  return JSON.stringify(
    {
      nbformat: 4,
      nbformat_minor: 5,
      metadata: {
        accelerator: 'GPU',
        colab: {
          gpuType: 'T4',
          provenance: [],
        },
        kernelspec: {
          display_name: 'Python 3',
          name: 'python3',
        },
        language_info: {
          name: 'python',
        },
      },
      cells,
    },
    null,
    2
  );
}

/**
 * Generates a ready-to-run Google Colab notebook that mounts Google Drive,
 * pulls your cleaned vocal takes from New Dawn Studio / Voice Datasets,
 * downloads free pre-trained Hugging Face checkpoints (RVC v2 / RMVPE / HuBERT),
 * trains your singing voice model on a free T4 GPU, and saves the finished model back to Drive.
 */
export function buildRvcColabNotebook(profile: VoiceTrainingProfile): {
  fileName: string;
  content: string;
} {
  const modelSlug = slugify(profile.voiceName || 'new-dawn-voice');
  const folderName = `${profile.voiceName} Dataset`;
  const srNum = profile.blueprint?.sampleRate?.includes('48')
    ? 48000
    : profile.blueprint?.sampleRate?.includes('32')
    ? 32000
    : 40000;
  const srTag = srNum === 48000 ? '48k' : srNum === 32000 ? '32k' : '40k';
  const epochs = profile.blueprint?.recommendedEpochs || 220;
  const batchSize = profile.blueprint?.batchSize || 8;
  const pitchExtractor = profile.blueprint?.pitchExtractor || 'rmvpe';

  const content = wrapNotebook([
    mdCell([
      `# New Dawn Studio — Automated Voice Model Trainer (${profile.voiceName})`,
      '',
      'Runs on a **free Google Colab T4 GPU** using open-source pre-trained checkpoints from **Hugging Face** (`lj1995/VoiceConversionWebUI`).',
      '',
      '### How to run:',
      '1. In Colab, go to **Runtime → Change runtime type → T4 GPU**.',
      '2. Click **Runtime → Run all**.',
      `3. Approve Google Drive access so it automatically loads \`New Dawn Studio/Voice Datasets/${folderName}\`.`,
      '4. Your trained `.pth` model and `.index` file are automatically saved back to Google Drive.',
    ]),
    codeCell([
      '# 1. Check GPU availability & mount Google Drive',
      '!nvidia-smi --query-gpu=name,memory.total --format=csv,noheader',
      'from google.colab import drive',
      'drive.mount("/content/drive")',
      'import os',
      `DATASET_DIR = "/content/drive/MyDrive/New Dawn Studio/Voice Datasets/${folderName}"`,
      `OUTPUT_DIR = "/content/drive/MyDrive/New Dawn Studio/Voice Datasets/${modelSlug}-trained"`,
      'os.makedirs(OUTPUT_DIR, exist_ok=True)',
      'assert os.path.isdir(DATASET_DIR), f"Dataset folder not found: {DATASET_DIR}. Save your cleaned dataset from New Dawn Studio first."',
      'wavs = [f for f in os.listdir(DATASET_DIR) if f.lower().endswith((".wav", ".mp3", ".flac", ".m4a"))]',
      'print(f"Found {len(wavs)} vocal takes in Drive:", wavs)',
    ]),
    codeCell([
      '# 2. Install Applio / RVC v2 tooling & free pre-trained Hugging Face checkpoints',
      '%cd /content',
      '!if [ ! -d "Applio" ]; then git clone --depth 1 https://github.com/IAHispano/Applio.git; fi',
      '%cd /content/Applio',
      '!pip install -q --upgrade pip',
      '!pip install -q -r requirements.txt huggingface_hub soundfile librosa',
      '!python core.py prerequisites --pretraineds_hifigan True --models True --exe False',
    ]),
    codeCell([
      '# 3. Copy cleaned dataset locally and run preprocessing + pitch extraction',
      'import shutil',
      `MODEL_NAME = "${modelSlug}"`,
      'LOCAL_DATA = f"/content/datasets/{MODEL_NAME}"',
      'os.makedirs(LOCAL_DATA, exist_ok=True)',
      'for f in os.listdir(DATASET_DIR):',
      '    if f.lower().endswith((".wav", ".mp3", ".flac", ".m4a")):',
      '        shutil.copy2(os.path.join(DATASET_DIR, f), os.path.join(LOCAL_DATA, f))',
      '',
      `!python core.py preprocess --model_name "{MODEL_NAME}" --dataset_path "{LOCAL_DATA}" --sample_rate ${srNum} --cpu_cores 2 --cut_preprocess Automatic --process_effects False --noise_reduction True --noise_reduction_strength 0.55`,
      `!python core.py extract --model_name "{MODEL_NAME}" --f0_method "${pitchExtractor}" --hop_length ${profile.blueprint?.hopLength || 128} --cpu_cores 2 --gpu 0 --sample_rate ${srNum} --embedder_model contentvec`,
    ]),
    codeCell([
      '# 4. Train voice model & build FAISS feature index',
      `!python core.py train --model_name "{MODEL_NAME}" --save_every_epoch 50 --save_only_latest True --save_every_weights True --total_epoch ${epochs} --sample_rate ${srNum} --batch_size ${batchSize} --gpu 0 --overtraining_detector True --overtraining_threshold 50 --pretrained True --custom_pretrained False --cleanup False --cache_data_in_gpu False --index_algorithm Auto`,
      '!python core.py index --model_name "{MODEL_NAME}" --index_algorithm Auto',
    ]),
    codeCell([
      '# 5. Automatically archive trained .pth model & .index file back to Google Drive',
      'import glob',
      'weights = glob.glob(f"logs/{MODEL_NAME}/*.pth") + glob.glob(f"assets/weights/{MODEL_NAME}*.pth")',
      'indexes = glob.glob(f"logs/{MODEL_NAME}/added_*.index")',
      'for path in weights + indexes:',
      '    dest = os.path.join(OUTPUT_DIR, os.path.basename(path))',
      '    shutil.copy2(path, dest)',
      '    print("Saved to Drive:", dest)',
      'print(f"Done! Sample rate: ${srTag} | Epochs: ${epochs}. Use these files in Applio/RVC/Kits to convert guide vocals, then import back into New Dawn Studio.")',
    ]),
  ]);

  return {
    fileName: `${modelSlug}-rvc-colab-trainer.ipynb`,
    content,
  };
}

/**
 * Generates a free Google Colab notebook running Meta's pre-trained Demucs v4 (`htdemucs`)
 * directly on tracks stored inside Google Drive (New Dawn Studio / Masters & Stems).
 */
export function buildDemucsColabNotebook(): {
  fileName: string;
  content: string;
} {
  const content = wrapNotebook([
    mdCell([
      '# New Dawn Studio — Automated 4-Stem Separator (Demucs v4)',
      '',
      'Splits any track in `New Dawn Studio/Masters & Stems` into clean **Vocals, Drums, Bass, and Other** WAV stems using Meta’s free pre-trained `htdemucs_ft` model, then saves the stems back into Google Drive.',
    ]),
    codeCell([
      '# 1. Mount Google Drive and install Demucs (free open-source)',
      'from google.colab import drive',
      'drive.mount("/content/drive")',
      '!pip install -q -U demucs torchaudio soundfile',
      'import os, glob',
      'IN_DIR = "/content/drive/MyDrive/New Dawn Studio/Masters & Stems"',
      'OUT_DIR = "/content/drive/MyDrive/New Dawn Studio/Separated Stems"',
      'os.makedirs(OUT_DIR, exist_ok=True)',
      'tracks = glob.glob(os.path.join(IN_DIR, "*.wav")) + glob.glob(os.path.join(IN_DIR, "*.mp3")) + glob.glob(os.path.join(IN_DIR, "*.m4a"))',
      'print(f"Found {len(tracks)} track(s) to split:", [os.path.basename(t) for t in tracks])',
    ]),
    codeCell([
      '# 2. Run Demucs htdemucs_ft separation and save clean 24-bit WAV stems to Google Drive',
      'import subprocess',
      'for track_path in tracks:',
      '    print("Separating:", os.path.basename(track_path))',
      '    subprocess.run(["demucs", "-n", "htdemucs_ft", "--int24", "-o", OUT_DIR, track_path], check=True)',
      'print("All tracks separated into vocals.wav, drums.wav, bass.wav, and other.wav inside Google Drive!")',
    ]),
  ]);

  return {
    fileName: 'new-dawn-demucs-stem-splitter.ipynb',
    content,
  };
}
