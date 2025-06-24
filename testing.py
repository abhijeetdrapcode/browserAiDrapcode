import asyncio # 1. Import asyncio
from langchain_google_genai import ChatGoogleGenerativeAI
from browser_use import Agent
from dotenv import load_dotenv
import os

# Read GOOGLE_API_KEY from .env file
load_dotenv()

# 2. Define an async function to hold your main logic
async def main():
    # Check if the API key is available
    if not os.getenv("GOOGLE_API_KEY"):
        print("Error: GOOGLE_API_KEY not found in the .env file.")
        return

    # Initialize the model
    llm = ChatGoogleGenerativeAI(model='gemini-2.0-flash')

    # Create an agent instance
    agent = Agent(
        task="open amazon and search for iphone 14 pro max on amazon only and then remove iphone 14 pro max and serch for iphone 15 pro max",
        llm=llm
    )

    print("🤖 Agent initialized. Starting task...")

    # 3. Use 'await' to run the async method
    result = await agent.run()

    # Print the final result
    print("\n✅ Final Answer:")
    print(result)

# 4. Run the main async function
if __name__ == "__main__":
    asyncio.run(main())