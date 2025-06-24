import asyncio
from langchain_google_genai import ChatGoogleGenerativeAI
from dotenv import load_dotenv
from browser_use import BrowserSession, Agent
import os

# Read GOOGLE_API_KEY from .env file
load_dotenv()

async def main():
    # Check if the API key is available
    if not os.getenv("GOOGLE_API_KEY"):
        print("Error: GOOGLE_API_KEY not found in the .env file.")
        return

    # Initialize the model
    llm = ChatGoogleGenerativeAI(model='gemini-2.0-flash')

    # Initialize browser session specifically for Google Chrome
    browser_session = BrowserSession(
        headless=False,
        browser_type='chromium',
        channel='chrome',
        viewport={'width': 964, 'height': 647},
        user_data_dir='/home/acer/coding/browserAI/customBrowserAi',
    )

    # agent = Agent('open monkeytype.com and click on word and then click on 25 and then complete the test. Write correctly dont make mistakes. Type as fast as you can with 100 percent accuracy', browser_session=browser_session, llm=llm)
    agent = Agent('Go to hugging face and get the name of the top 10 used ai models and display them in a json format', browser_session=browser_session, llm=llm)

    print("🤖 Agent initialized. Starting task...")

    result = await agent.run()

    # Print the final result
    print("\n✅ Final Answer:")
    print(result)

# Run the main async function
if __name__ == "__main__":
    asyncio.run(main())