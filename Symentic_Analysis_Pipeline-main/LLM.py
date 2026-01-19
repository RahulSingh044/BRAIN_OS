from transformers import AutoModelForCausalLM, AutoTokenizer
import torch


MODEL_NAME = "Qwen/Qwen2.5-1.5B-Instruct"

print(f"⏳ Loading {MODEL_NAME}...")
try:
    tokenizer = AutoTokenizer.from_pretrained(MODEL_NAME)
    model = AutoModelForCausalLM.from_pretrained(
        MODEL_NAME, 
        torch_dtype="auto", 
        device_map="auto"
    )
    print(f"✅ {MODEL_NAME} loaded.")
except Exception as e:
    print(f"❌ Error loading model: {e}")
    raise e

def infer_semantic_text(content: str):
    """
    Summarizes code or text using Qwen 2.5.
    """
    if not content or not content.strip():
        return ["No content provided."]

    snippet = content.strip()[:2000]

    messages = [
        {"role": "system", "content": "You are a helpful assistant. You provide clear, one-sentence summaries of code or text."},
        {"role": "user", "content": f"Explain exactly what this does in one simple sentence:\n\n{snippet}"}
    ]

    text_input = tokenizer.apply_chat_template(
        messages, 
        tokenize=False, 
        add_generation_prompt=True
    )

    try:
        model_inputs = tokenizer([text_input], return_tensors="pt").to(model.device)

        generated_ids = model.generate(
            **model_inputs,
            max_new_tokens=60,  # Keep summary short
            temperature=0.3,    # Low creativity (more factual)
            do_sample=True      # Allows for natural phrasing
        )

        # Decode only the NEW part (the response), not the input prompt
        generated_ids = [
            output_ids[len(input_ids):] for input_ids, output_ids in zip(model_inputs.input_ids, generated_ids)
        ]
        
        summary = tokenizer.batch_decode(generated_ids, skip_special_tokens=True)[0]
        
        return [summary.strip()]

    except Exception as e:
        print(f"Inference error: {e}")
        return ["Summary unavailable."]
    


# Testing
if __name__ == "__main__":
    print("\n--- TEST RESULTS ---")
    
    # Test 1: Code
    code = "def product(x, y): return x * y"
    print(f"Input: {code}")
    print(f"Result: {infer_semantic_text(code)[0]}")
    print("-" * 20)

    # Test 2: Text
    text = "My cat is white and likes milk. She plays with yarn and sleeps a lot."
    print(f"Input: {text}")
    print(f"Result: {infer_semantic_text(text)[0]}")