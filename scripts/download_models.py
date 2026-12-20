"""Fetch the local models once, while the image is built."""
import sys

from fastembed import TextEmbedding
from fastembed.rerank.cross_encoder import TextCrossEncoder
from faster_whisper import WhisperModel

where = sys.argv[1]
TextEmbedding("BAAI/bge-small-en-v1.5", cache_dir=where)
TextCrossEncoder("Xenova/ms-marco-MiniLM-L-6-v2", cache_dir=where)
WhisperModel("base.en", device="cpu", compute_type="int8", download_root=where)
print("Models ready in", where)
