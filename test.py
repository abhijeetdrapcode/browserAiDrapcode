import asyncio
import time
from langchain_google_genai import ChatGoogleGenerativeAI
from browser_use import Agent
from dotenv import load_dotenv
import os

# Load environment variables
load_dotenv()

async def main():
    # Check if API key is loaded
    if not os.getenv("GOOGLE_API_KEY"):
        print("Error: GOOGLE_API_KEY not found in environment variables")
        return

    try:
        # Initialize the model with rate limiting parameters
        llm = ChatGoogleGenerativeAI(
            model='gemini-2.0-flash-exp',
            max_retries=3,
            request_timeout=60
        )

        # Create agent with a simple task
        agent = Agent(
            task="Navigate to google.com and take a screenshot",
            llm=llm,
            # Disable memory to avoid the warning if you don't have memory package
            enable_memory=False
        )

        print("Starting browser agent...")
        
        # Add a small delay to avoid hitting rate limits immediately
        await asyncio.sleep(2)
        
        # Run the agent (this is async)
        result = await agent.run()
        print("Agent completed successfully!")
        print("Result:", result)
        
    except Exception as e:
        print(f"Error occurred: {e}")
        
        # If it's a rate limit error, suggest waiting
        if "429" in str(e) or "exhausted" in str(e).lower():
            print("\n💡 Suggestion: You've hit API rate limits. Try:")
            print("   1. Wait 10-15 minutes and try again")
            print("   2. Check your Google AI Studio quota")
            print("   3. Consider upgrading your API plan")

# Run the async main function
if __name__ == "__main__":
    asyncio.run(main())