import asyncio
import json
import os
from datetime import datetime
from dotenv import load_dotenv
from browser_use import BrowserSession, Agent
from langchain_google_genai import ChatGoogleGenerativeAI
from langchain_core.messages import HumanMessage
from tenacity import retry, stop_after_attempt, wait_exponential, retry_if_exception_type

# Load environment variables
load_dotenv()

# Rate limit configuration for Gemini API (free tier: ~15 RPM, using 12 for safety)
CALLS_PER_MINUTE = 12
ONE_MINUTE = 60

# Custom exception for rate limit errors
class RateLimitError(Exception):
    pass

# Simple rate limiter without external dependency
async def rate_limit():
    """Simple rate limiter to ensure no more than CALLS_PER_MINUTE per minute."""
    global last_calls
    if 'last_calls' not in globals():
        last_calls = []
    now = datetime.now().timestamp()
    # Remove calls older than 1 minute
    last_calls = [t for t in last_calls if now - t < ONE_MINUTE]
    if len(last_calls) >= CALLS_PER_MINUTE:
        sleep_time = ONE_MINUTE - (now - last_calls[0])
        if sleep_time > 0:
            print(f"Rate limit reached. Sleeping for {sleep_time:.2f} seconds...")
            await asyncio.sleep(sleep_time)
    last_calls.append(now)

@retry(
    stop=stop_after_attempt(3),
    wait=wait_exponential(multiplier=1, min=4, max=60),
    retry=retry_if_exception_type((RateLimitError, Exception)),
    before_sleep=lambda retry_state: print(f"Retrying after {retry_state.next_action.sleep} seconds...")
)
async def run_agent(agent):
    """Run the agent with retry logic and rate limiting."""
    try:
        await rate_limit()  # Apply rate limiting
        return await agent.run()
    except Exception as e:
        if "rate limit" in str(e).lower():
            raise RateLimitError(f"Rate limit exceeded: {e}")
        raise Exception(f"Agent execution failed: {e}")

async def main():
    # Check if the API key is available
    api_key = os.getenv("GOOGLE_API_KEY")
    if not api_key:
        print("Error: GOOGLE_API_KEY not found in the .env file.")
        print("Please ensure your .env file contains GOOGLE_API_KEY=YOUR_API_KEY")
        return

    # Initialize the model with error handling
    try:
        llm = ChatGoogleGenerativeAI(
            model='gemini-1.5-flash',  # Correct model name
            google_api_key=api_key,
            max_retries=2,
            timeout=30
        )
        # Test API connection with a proper HumanMessage
        test_response = await llm.ainvoke([HumanMessage(content="Ping")])
        if not test_response or not hasattr(test_response, 'content'):
            raise Exception("Failed to connect to Gemini API or invalid response")
        print("✅ Successfully connected to Gemini API")
    except Exception as e:
        print(f"Error initializing Gemini model or connecting to API: {e}")
        print("Please check your API key and network connection.")
        return

    # Initialize browser session in headless mode
    try:
        browser_session = BrowserSession(
            headless=True,
            browser_type='chromium',
            channel='chrome',
            viewport={'width': 1280, 'height': 720},
            user_data_dir='/home/acer/coding/browserAI/customBrowserAi',
        )
    except Exception as e:
        print(f"Error initializing browser session: {e}")
        return

    # Initialize agent for the task
    agent_task = "Search for the top 10 AI models for text generation and return them in a JSON format"
    agent = Agent(agent_task, browser_session=browser_session, llm=llm)

    print("🤖 Agent initialized. Starting task...")

    # Run agent with rate limiting and retries
    result = None
    try:
        result = await run_agent(agent)
    except Exception as e:
        print(f"❌ Failed to execute task after retries: {e}")
        return

    # Process and save result to JSON file
    try:
        # Create output directory
        output_dir = os.path.join(os.path.dirname(__file__), "output")
        os.makedirs(output_dir, exist_ok=True)

        # Generate timestamped filename
        timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        output_filename = os.path.join(output_dir, f"top_ai_models_{timestamp}.json")

        # Handle AgentHistoryList output
        json_string = None
        if hasattr(result, 'all_results'):  # Check if result is AgentHistoryList
            # Extract JSON from the final successful ActionResult
            for action_result in result.all_results:
                if action_result.is_done and action_result.success:
                    json_string = action_result.extracted_content
                    # Remove success message prefix if present
                    if json_string.startswith('Successfully searched'):
                        json_string = json_string.split('```json\n', 1)[1].rsplit('\n```', 1)[0]
                    break
        else:
            json_string = result

        # Attempt to parse result as JSON
        parsed_data = json_string
        if isinstance(json_string, str):
            try:
                # Clean potential markdown or extra whitespace
                cleaned_result = json_string.strip().replace('```json\n', '').replace('\n```', '')
                parsed_data = json.loads(cleaned_result)
            except json.JSONDecodeError as e:
                print(f"❌ Agent's output is not valid JSON: {e}")
                # Save raw output as text file
                txt_filename = os.path.join(output_dir, f"top_ai_models_{timestamp}.txt")
                with open(txt_filename, 'w', encoding='utf-8') as f:
                    f.write(str(json_string))
                print(f"📝 Saved raw output to {txt_filename}")
                return

        # Save parsed JSON to file
        with open(output_filename, 'w', encoding='utf-8') as f:
            json.dump(parsed_data, f, indent=4, ensure_ascii=False)
        print(f"\n✅ Final Answer from Agent:")
        print(json.dumps(parsed_data, indent=4))
        print(f"✨ Successfully saved extracted JSON data to {output_filename}")

    except Exception as e:
        print(f"❌ Error processing or saving JSON: {e}")
        # Save raw output as fallback
        txt_filename = os.path.join(output_dir, f"top_ai_models_{timestamp}.txt")
        with open(txt_filename, 'w', encoding='utf-8') as f:
            f.write(str(result))
        print(f"📝 Saved raw output to {txt_filename}")

    finally:
        # Clean up browser session
        try:
            await browser_session.close()
        except Exception as e:
            print(f"Error closing browser session: {e}")

if __name__ == "__main__":
    asyncio.run(main())
